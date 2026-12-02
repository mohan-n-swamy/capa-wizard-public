import { query } from '../db/pool';
import { generateStructuredJSON } from '../ai/orchestrator';
import { WHY_EVALUATOR_SYSTEM_PROMPT, buildWhyEvaluatorPrompt } from '../ai/why-evaluator-prompts';
import { HINT_SYSTEM_PROMPT, buildHintPrompt } from '../ai/hint-prompts';
import { gatherGenerationContext } from './fishbone-service';

// ── Types ──────────────────────────────────────────────────────────────

export interface WhyEntry {
  id: string;
  chain_id: string;
  parent_entry_id: string | null;
  sequence: number;
  question: string;
  answer: string | null;
  ai_pushback: string | null;
  revised_answer: string | null;
  depth_assessment: 'SURFACE' | 'OPERATIONAL' | 'SYSTEMIC' | null;
  ai_generated: boolean;
  is_root_cause: boolean;
  suggested_action: string | null;
  created_at: string;
}

export interface FiveWhyChain {
  id: string;
  capa_id: string;
  failure_point_id: string | null;
  category: string;
  owner_id: string | null;
  problem_statement: string;
  root_cause: string | null;
  status: 'IN_PROGRESS' | 'COMPLETE' | 'NEEDS_REWORK';
  ai_generated: boolean;
  validation_status: 'PENDING' | 'CONFIRMED' | 'EDITED' | null;
  created_at: string;
  entries: WhyEntry[];
}

type DepthAssessment = 'SURFACE' | 'OPERATIONAL' | 'SYSTEMIC';

// ── Depth assessment ───────────────────────────────────────────────────

const SYSTEMIC_KEYWORDS = [
  'policy', 'system', 'process', 'governance', 'culture',
  'organizational', 'structural', 'design', 'architecture',
  'framework', 'standard', 'procedure', 'protocol', 'regulation',
];

const BLAME_KEYWORDS = [
  'forgot', 'mistake', 'careless', "didn't", 'did not',
  'negligent', 'lazy', 'incompetent', 'failed to',
];

export function assessDepth(sequence: number, answer: string): DepthAssessment {
  const lower = answer.toLowerCase();

  // Blame override: stays SURFACE regardless of sequence
  if (BLAME_KEYWORDS.some((kw) => lower.includes(kw))) {
    return 'SURFACE';
  }

  // Systemic keyword override: upgrade to SYSTEMIC
  if (SYSTEMIC_KEYWORDS.some((kw) => lower.includes(kw))) {
    return 'SYSTEMIC';
  }

  // Sequence-based heuristic
  if (sequence <= 2) return 'SURFACE';
  if (sequence <= 4) return 'OPERATIONAL';
  return 'SYSTEMIC';
}

// ── Service functions ──────────────────────────────────────────────────

/**
 * Creates a single 5-Why chain for a confirmed failure point.
 * Called when the user confirms a failure point during interactive validation.
 */
export async function createChainForFailurePoint(
  capaId: string,
  failurePointId: string,
  _incidentContext: string,
): Promise<any> {
  const fpResult = await query(
    `SELECT fp.description, fc.name as category_name
     FROM failure_points fp
     JOIN fishbone_categories fc ON fp.category_id = fc.id
     WHERE fp.id = $1`,
    [failurePointId],
  );
  const fp = fpResult.rows[0];
  if (!fp) throw new Error('Failure point not found');

  // Check for existing chain to prevent duplicates (double-click, retry)
  const existing = await query(
    'SELECT id FROM five_why_chains WHERE failure_point_id = $1',
    [failurePointId],
  );
  if (existing.rows.length > 0) {
    return getChain(existing.rows[0].id);
  }

  const chainResult = await query(
    `INSERT INTO five_why_chains (capa_id, failure_point_id, category, problem_statement, status)
     VALUES ($1, $2, $3, $4, 'IN_PROGRESS')
     RETURNING *`,
    [capaId, failurePointId, fp.category_name, fp.description],
  );
  const chain = chainResult.rows[0];

  const firstQuestion = `Why did this failure occur: "${fp.description}"?`;
  await query(
    `INSERT INTO why_entries (chain_id, sequence, question)
     VALUES ($1, 1, $2)`,
    [chain.id, firstQuestion],
  );

  return getChain(chain.id);
}

/**
 * Get all chains for a CAPA with their why_entries ordered by sequence.
 */
export async function getChains(capaId: string): Promise<FiveWhyChain[]> {
  const { rows: chainRows } = await query(
    `SELECT * FROM five_why_chains WHERE capa_id = $1 ORDER BY created_at ASC`,
    [capaId],
  );

  const chains: FiveWhyChain[] = [];

  for (const chain of chainRows) {
    const { rows: entries } = await query(
      `SELECT * FROM why_entries WHERE chain_id = $1 ORDER BY sequence ASC`,
      [chain.id],
    );
    chains.push({ ...chain, entries });
  }

  return chains;
}

/**
 * Get a single chain with all why_entries.
 */
export async function getChain(chainId: string): Promise<FiveWhyChain | null> {
  const { rows: chainRows } = await query(
    `SELECT * FROM five_why_chains WHERE id = $1`,
    [chainId],
  );

  if (chainRows.length === 0) return null;

  const chain = chainRows[0];
  const { rows: entries } = await query(
    `SELECT * FROM why_entries WHERE chain_id = $1 ORDER BY sequence ASC`,
    [chain.id],
  );

  return { ...chain, entries };
}

/**
 * Answer a why entry. Assesses depth and auto-creates next why if needed.
 */
export async function answerWhy(
  chainId: string,
  entryId: string,
  answer: string,
): Promise<WhyEntry> {
  // Get the current entry
  const { rows: entryRows } = await query(
    `SELECT * FROM why_entries WHERE id = $1 AND chain_id = $2`,
    [entryId, chainId],
  );

  if (entryRows.length === 0) {
    throw new Error('Why entry not found');
  }

  const entry = entryRows[0];
  const depth = assessDepth(entry.sequence, answer);

  // Update with answer and depth
  const { rows: updated } = await query(
    `UPDATE why_entries
     SET answer = $1, depth_assessment = $2
     WHERE id = $3
     RETURNING *`,
    [answer, depth, entryId],
  );

  // Check for existing branches before auto-creating next entry
  const { rows: branches } = await query(
    'SELECT id FROM why_entries WHERE parent_entry_id = $1',
    [entryId],
  );

  // Only auto-create next entry if no branches exist from this node
  if (branches.length === 0 && entry.sequence < 5 && depth !== 'SYSTEMIC') {
    await query(
      `INSERT INTO why_entries (chain_id, sequence, question)
       VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING`,
      [chainId, entry.sequence + 1, 'Why did that happen?'],
    );
  }

  return updated[0];
}

/**
 * Add AI pushback to an entry.
 */
export async function addAIPushback(
  entryId: string,
  pushback: string,
): Promise<WhyEntry> {
  const { rows, rowCount } = await query(
    `UPDATE why_entries SET ai_pushback = $1 WHERE id = $2 RETURNING *`,
    [pushback, entryId],
  );

  if (rowCount === 0) {
    throw new Error('Why entry not found');
  }

  return rows[0];
}

/**
 * Revise an answer after AI pushback, re-assess depth.
 */
export async function reviseAnswer(
  entryId: string,
  revisedAnswer: string,
): Promise<WhyEntry> {
  // Get current entry for sequence
  const { rows: current } = await query(
    `SELECT * FROM why_entries WHERE id = $1`,
    [entryId],
  );

  if (current.length === 0) {
    throw new Error('Why entry not found');
  }

  const entry = current[0];

  // If this is a root cause entry, preserve SYSTEMIC depth — never re-assess
  const depth = entry.is_root_cause ? 'SYSTEMIC' : assessDepth(entry.sequence, revisedAnswer);

  const { rows } = await query(
    `UPDATE why_entries
     SET revised_answer = $1, depth_assessment = $2
     WHERE id = $3
     RETURNING *`,
    [revisedAnswer, depth, entryId],
  );

  // Never auto-create next entry for a root cause — it's the terminal node
  if (!entry.is_root_cause && entry.sequence < 5 && depth !== 'SYSTEMIC') {
    const { rows: existing } = await query(
      `SELECT id FROM why_entries WHERE chain_id = $1 AND sequence = $2`,
      [entry.chain_id, entry.sequence + 1],
    );
    if (existing.length === 0) {
      await query(
        `INSERT INTO why_entries (chain_id, sequence, question)
         VALUES ($1, $2, $3)`,
        [entry.chain_id, entry.sequence + 1, 'Why did that happen?'],
      );
    }
  }

  return rows[0];
}

/**
 * Complete a chain with a root cause summary.
 */
export async function completeChain(
  chainId: string,
  rootCause: string,
): Promise<FiveWhyChain> {
  const { rows, rowCount } = await query(
    `UPDATE five_why_chains
     SET root_cause = $1, status = 'COMPLETE'
     WHERE id = $2
     RETURNING *`,
    [rootCause, chainId],
  );

  if (rowCount === 0) {
    throw new Error('Chain not found');
  }

  // Fetch entries for the response
  const { rows: entries } = await query(
    `SELECT * FROM why_entries WHERE chain_id = $1 ORDER BY sequence ASC`,
    [chainId],
  );

  return { ...rows[0], entries };
}

/**
 * Assign an owner to a chain.
 */
export async function assignOwner(
  chainId: string,
  ownerId: string,
): Promise<FiveWhyChain> {
  const { rows, rowCount } = await query(
    `UPDATE five_why_chains SET owner_id = $1 WHERE id = $2 RETURNING *`,
    [ownerId, chainId],
  );

  if (rowCount === 0) {
    throw new Error('Chain not found');
  }

  const { rows: entries } = await query(
    `SELECT * FROM why_entries WHERE chain_id = $1 ORDER BY sequence ASC`,
    [chainId],
  );

  return { ...rows[0], entries };
}

/**
 * Checks how many AI-generated 5-Why chains exist for a CAPA.
 * Used for idempotency — if > 0, skip AI call and return existing data.
 */
export async function checkExistingAIChains(capaId: string): Promise<number> {
  const { rows } = await query(
    `SELECT COUNT(*)::int AS count
     FROM five_why_chains
     WHERE capa_id = $1 AND ai_generated = true`,
    [capaId],
  );
  return rows[0].count as number;
}


/**
 * Validates an entry by confirming or editing its answer.
 * If status is 'EDITED' and answer is provided, updates the entry's answer.
 * Also updates the chain's validation_status to track validation progress.
 */
export async function validateEntry(
  entryId: string,
  status: 'CONFIRMED' | 'EDITED',
  answer?: string,
) {
  // First, get the entry to find its chain_id
  const { rows: entryRows } = await query(
    'SELECT * FROM why_entries WHERE id = $1',
    [entryId],
  );

  if (entryRows.length === 0) {
    return null;
  }

  const entry = entryRows[0];

  // Update answer if editing
  if (status === 'EDITED' && answer) {
    await query(
      'UPDATE why_entries SET answer = $1 WHERE id = $2',
      [answer, entryId],
    );
  }

  // Update chain's validation_status
  await query(
    'UPDATE five_why_chains SET validation_status = $1 WHERE id = $2',
    [status, entry.chain_id],
  );

  // Return updated entry
  const { rows } = await query(
    'SELECT * FROM why_entries WHERE id = $1',
    [entryId],
  );

  return rows[0];
}

/**
 * Evaluates a user's answer to a why-entry using AI.
 * Saves the raw answer immediately, then calls AI for depth assessment,
 * pushback detection, branch detection, and root cause identification.
 */
export async function interactiveAnswer(
  chainId: string,
  entryId: string,
  answer: string,
  capaId: string,
): Promise<{
  depth: string;
  quality_issue: string | null;
  pushback_question: string | null;
  cleaned_answer: string;
  grammar_diff: string | null;
  branches: Array<{ thread_label: string; next_question: string; new_entry_id: string }> | null;
  is_root_cause: boolean;
  suggested_action: string | null;
  next_question: string | null;
  next_entry_id: string | null;
}> {
  // Save raw answer immediately (before AI call)
  await query(
    'UPDATE why_entries SET answer = $1, grammar_original = $1 WHERE id = $2',
    [answer, entryId],
  );

  const chain = await getChain(chainId);
  if (!chain) throw new Error('Chain not found');

  const entry = chain.entries.find((e: any) => e.id === entryId);
  if (!entry) throw new Error('Entry not found');

  const incidentContext = await gatherGenerationContext(capaId);

  const fpResult = await query(
    'SELECT description FROM failure_points WHERE id = $1',
    [chain.failure_point_id],
  );
  const fpDescription = fpResult.rows[0]?.description || chain.problem_statement;

  const chainHistory = chain.entries
    .filter((e: any) => !e.parent_entry_id || e.id === entryId)
    .sort((a: any, b: any) => a.sequence - b.sequence)
    .map((e: any) => ({
      sequence: e.sequence,
      question: e.question,
      answer: e.id === entryId ? answer : e.answer,
    }));

  const aiResponse = await generateStructuredJSON(
    WHY_EVALUATOR_SYSTEM_PROMPT,
    buildWhyEvaluatorPrompt({
      incidentContext: incidentContext.slice(0, 2000),
      failurePointDescription: fpDescription,
      chainHistory,
      currentSequence: entry.sequence,
      currentAnswer: answer,
    }),
  ) as any;

  // Validate LLM response shape before DB writes
  const VALID_DEPTHS = ['SURFACE', 'OPERATIONAL', 'SYSTEMIC'];
  const depth = typeof aiResponse.depth === 'string' && VALID_DEPTHS.includes(aiResponse.depth)
    ? aiResponse.depth : null;
  const cleanedAnswer = typeof aiResponse.cleaned_answer === 'string'
    ? aiResponse.cleaned_answer : answer;
  const isRootCause = typeof aiResponse.is_root_cause === 'boolean'
    ? aiResponse.is_root_cause : false;
  const suggestedAction = typeof aiResponse.suggested_action === 'string'
    ? aiResponse.suggested_action : null;
  const pushbackQuestion = typeof aiResponse.pushback_question === 'string'
    ? aiResponse.pushback_question : null;
  const qualityIssue = typeof aiResponse.quality_issue === 'string'
    ? aiResponse.quality_issue : null;
  const grammarDiff = typeof aiResponse.grammar_diff === 'string'
    ? aiResponse.grammar_diff : null;
  const nextQuestion = typeof aiResponse.next_question === 'string'
    ? aiResponse.next_question : null;
  const branchesDetected = Array.isArray(aiResponse.branches_detected)
    ? aiResponse.branches_detected : null;

  // Update entry with validated AI assessment
  await query(
    `UPDATE why_entries
     SET answer = $1, depth_assessment = $2, is_root_cause = $3,
         suggested_action = $4, action_status = $5
     WHERE id = $6`,
    [
      cleanedAnswer,
      depth,
      isRootCause,
      suggestedAction,
      isRootCause ? 'PROPOSED' : null,
      entryId,
    ],
  );

  // Handle branches
  let branches: Array<{ thread_label: string; next_question: string; new_entry_id: string }> | null = null;
  if (branchesDetected && branchesDetected.length > 0) {
    branches = [];
    for (const branch of branchesDetected) {
      if (typeof branch.next_question !== 'string') continue;
      const branchResult = await query(
        `INSERT INTO why_entries (chain_id, parent_entry_id, sequence, question)
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [chainId, entryId, entry.sequence + 1, branch.next_question],
      );
      branches.push({
        thread_label: typeof branch.thread_label === 'string' ? branch.thread_label : 'Branch',
        next_question: branch.next_question,
        new_entry_id: branchResult.rows[0].id,
      });
    }
    if (branches.length === 0) branches = null;
  }

  // Create next entry if no pushback, no branches, no root cause
  let nextEntryId: string | null = null;
  if (!pushbackQuestion && !branches && !isRootCause && nextQuestion) {
    if (entry.sequence < 20) {
      const nextResult = await query(
        `INSERT INTO why_entries (chain_id, parent_entry_id, sequence, question)
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [chainId, entryId, entry.sequence + 1, nextQuestion],
      );
      nextEntryId = nextResult.rows[0].id;
    }
  }

  if (pushbackQuestion) {
    await query(
      'UPDATE why_entries SET ai_pushback = $1 WHERE id = $2',
      [pushbackQuestion, entryId],
    );
  }

  return {
    depth,
    quality_issue: qualityIssue,
    pushback_question: pushbackQuestion,
    cleaned_answer: cleanedAnswer,
    grammar_diff: grammarDiff,
    branches,
    is_root_cause: isRootCause,
    suggested_action: suggestedAction,
    next_question: nextQuestion,
    next_entry_id: nextEntryId,
  };
}

/**
 * Returns AI-generated hint directions for the current why-entry.
 * Provides 2-4 possible investigative directions without giving the answer.
 */
export async function getHint(
  chainId: string,
  entryId: string,
  capaId: string,
): Promise<{ directions: Array<{ label: string; explanation: string }> }> {
  const chain = await getChain(chainId);
  if (!chain) throw new Error('Chain not found');

  const entry = chain.entries.find((e: any) => e.id === entryId);
  if (!entry) throw new Error('Entry not found');

  const incidentContext = await gatherGenerationContext(capaId);
  const fpResult = await query(
    'SELECT description FROM failure_points WHERE id = $1',
    [chain.failure_point_id],
  );

  const chainHistory = chain.entries
    .filter((e: any) => !e.parent_entry_id || e.id === entryId)
    .sort((a: any, b: any) => a.sequence - b.sequence)
    .map((e: any) => ({ sequence: e.sequence, question: e.question, answer: e.answer }));

  return await generateStructuredJSON(
    HINT_SYSTEM_PROMPT,
    buildHintPrompt({
      incidentContext: incidentContext.slice(0, 2000),
      failurePointDescription: fpResult.rows[0]?.description || chain.problem_statement,
      chainHistory,
      currentQuestion: entry.question,
    }),
  ) as any;
}

/**
 * Overrides an AI pushback on a why-entry.
 * Records the user's reason and advances to the next why-question.
 */
export async function overrideEntry(
  chainId: string,
  entryId: string,
  reason: string,
  _capaId: string,
): Promise<{ why_entry: any; next_question: string; next_entry_id: string }> {
  await query(
    'UPDATE why_entries SET override_reason = $1, ai_pushback = NULL WHERE id = $2',
    [reason, entryId],
  );

  const chain = await getChain(chainId);
  const entry = chain!.entries.find((e: any) => e.id === entryId)!;

  const nextQuestion = `Why did that happen — what systemic factor allowed "${entry.answer}" to occur?`;

  let nextEntryId = '';
  if (entry.sequence < 20) {
    const result = await query(
      `INSERT INTO why_entries (chain_id, parent_entry_id, sequence, question)
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [chainId, entryId, entry.sequence + 1, nextQuestion],
    );
    nextEntryId = result.rows[0].id;
  }

  const updatedEntry = await query('SELECT * FROM why_entries WHERE id = $1', [entryId]);

  return {
    why_entry: updatedEntry.rows[0],
    next_question: nextQuestion,
    next_entry_id: nextEntryId,
  };
}

/**
 * Accepts or edits a suggested corrective action for a root-cause why-entry.
 * Marks the chain COMPLETE when all root causes have accepted actions.
 */
export async function acceptAction(
  entryId: string,
  action: string,
  status: 'ACCEPTED' | 'EDITED',
): Promise<any> {
  await query(
    `UPDATE why_entries SET suggested_action = $1, action_status = $2 WHERE id = $3`,
    [action, status, entryId],
  );

  const entry = await query('SELECT chain_id FROM why_entries WHERE id = $1', [entryId]);
  const chainId = entry.rows[0].chain_id;

  const pendingRoots = await query(
    `SELECT COUNT(*) FROM why_entries
     WHERE chain_id = $1 AND is_root_cause = true AND (action_status IS NULL OR action_status = 'PROPOSED')`,
    [chainId],
  );

  if (parseInt(pendingRoots.rows[0].count) === 0) {
    const rootCauses = await query(
      `SELECT suggested_action FROM why_entries WHERE chain_id = $1 AND is_root_cause = true`,
      [chainId],
    );
    const summary = rootCauses.rows.map((r: any) => r.suggested_action).join('; ');
    await query(
      `UPDATE five_why_chains SET status = 'COMPLETE', root_cause = $1 WHERE id = $2`,
      [summary, chainId],
    );
  }

  const result = await query('SELECT * FROM why_entries WHERE id = $1', [entryId]);
  return result.rows[0];
}

/**
 * Creates a branch entry from an existing why-entry.
 * Used when one answer reveals multiple sub-causes that need parallel exploration.
 */
export async function branchEntry(
  chainId: string,
  parentEntryId: string,
  question: string,
  answer: string,
): Promise<WhyEntry> {
  // 1. Get parent entry to find its sequence
  const { rows: parentRows } = await query(
    'SELECT * FROM why_entries WHERE id = $1 AND chain_id = $2',
    [parentEntryId, chainId],
  );

  if (parentRows.length === 0) {
    throw new Error('Parent entry not found');
  }

  const parentEntry = parentRows[0];

  // 2. Insert new branch entry with sequence = parent.sequence + 1
  const { rows: newEntryRows } = await query(
    'INSERT INTO why_entries (chain_id, parent_entry_id, sequence, question, answer, ai_generated, is_root_cause) VALUES ($1, $2, $3, $4, $5, false, false) RETURNING *',
    [chainId, parentEntryId, parentEntry.sequence + 1, question, answer],
  );

  return newEntryRows[0];
}
