import { query } from '../db/pool';
import { generateStructuredJSON } from '../ai/orchestrator';
import { FISHBONE_SYSTEM_PROMPT, buildFishboneUserPrompt } from '../ai/generation-prompts';
import { CHALLENGE_SYSTEM_PROMPT, buildChallengeUserPrompt } from '../ai/challenge-prompts';

export type FishboneStatus = 'not_investigated' | 'in_progress' | 'complete' | 'needs_rework';

export const DEFAULT_CATEGORIES: Array<{
  name: string;
  standard_6m: string;
  sort_order: number;
}> = [
  { name: 'People',                       standard_6m: 'PEOPLE',      sort_order: 0 },
  { name: 'Equipment / Product / Systems', standard_6m: 'EQUIPMENT',   sort_order: 1 },
  { name: 'Process / Method',              standard_6m: 'PROCESS',     sort_order: 2 },
  { name: 'Materials / Inputs',            standard_6m: 'MATERIALS',   sort_order: 3 },
  { name: 'Measurement & Monitoring',      standard_6m: 'MEASUREMENT', sort_order: 4 },
  { name: 'Policy & Governance',           standard_6m: 'POLICY',      sort_order: 5 },
];

/**
 * Initialize the 6 default fishbone categories for a CAPA.
 * Returns 409-style if already initialized.
 */
export async function initializeFishbone(capaId: string) {
  // Check if categories already exist
  const { rows: existing } = await query(
    `SELECT COUNT(*)::int AS count FROM fishbone_categories WHERE capa_id = $1`,
    [capaId],
  );

  if (existing[0].count > 0) {
    return { alreadyExists: true, categories: [] };
  }

  const values: unknown[] = [];
  const placeholders: string[] = [];
  let idx = 1;

  for (const cat of DEFAULT_CATEGORIES) {
    placeholders.push(`($${idx}, $${idx + 1}, $${idx + 2}, $${idx + 3})`);
    values.push(capaId, cat.name, cat.standard_6m, cat.sort_order);
    idx += 4;
  }

  const { rows } = await query(
    `INSERT INTO fishbone_categories (capa_id, name, standard_6m, sort_order)
     VALUES ${placeholders.join(', ')}
     RETURNING *`,
    values,
  );

  return { alreadyExists: false, categories: rows };
}

/**
 * Get all categories for a CAPA with failure points and owner info.
 */
export async function getCategories(capaId: string) {
  const { rows: categories } = await query(
    `SELECT fc.id, fc.capa_id, fc.name, fc.standard_6m, fc.custom_label,
            fc.owner_id, fc.sort_order, fc.created_at,
            u.name AS owner_name, u.email AS owner_email
     FROM fishbone_categories fc
     LEFT JOIN users u ON u.id = fc.owner_id
     WHERE fc.capa_id = $1
     ORDER BY fc.sort_order ASC`,
    [capaId],
  );

  if (categories.length === 0) return [];

  // Fetch all failure points for these categories in one query
  const categoryIds = categories.map((c: { id: string }) => c.id);
  const { rows: failurePoints } = await query(
    `SELECT id, category_id, description, created_from, validation_status, user_response, ai_question,
            user_added, confirmation_context, confirmation_challenges, dismissal_justification,
            dismissal_challenges, dismissal_override, dismissal_override_reason, flagged_for_review,
            created_at
     FROM failure_points
     WHERE category_id = ANY($1)
     ORDER BY created_at ASC`,
    [categoryIds],
  );

  // Group failure points by category
  const fpMap = new Map<string, typeof failurePoints>();
  for (const fp of failurePoints) {
    const list = fpMap.get(fp.category_id) || [];
    list.push(fp);
    fpMap.set(fp.category_id, list);
  }

  return categories.map((cat: Record<string, unknown>) => {
    const fps = fpMap.get(cat.id as string) || [];
    return {
      ...cat,
      failure_points: fps,
      status: computeStatus(fps.length, cat.owner_id as string | null),
    };
  });
}

/**
 * Get a single category with its failure points.
 */
export async function getCategory(categoryId: string) {
  const { rows } = await query(
    `SELECT fc.id, fc.capa_id, fc.name, fc.standard_6m, fc.custom_label,
            fc.owner_id, fc.sort_order, fc.created_at,
            u.name AS owner_name, u.email AS owner_email
     FROM fishbone_categories fc
     LEFT JOIN users u ON u.id = fc.owner_id
     WHERE fc.id = $1`,
    [categoryId],
  );

  if (rows.length === 0) return null;

  const { rows: fps } = await query(
    `SELECT id, category_id, description, created_from, created_at
     FROM failure_points
     WHERE category_id = $1
     ORDER BY created_at ASC`,
    [categoryId],
  );

  const cat = rows[0];
  return {
    ...cat,
    failure_points: fps,
    status: computeStatus(fps.length, cat.owner_id),
  };
}

/**
 * Add a failure point to a category.
 */
export async function addFailurePoint(
  categoryId: string,
  description: string,
  source: 'AI_SUGGESTED' | 'USER_ADDED' = 'USER_ADDED',
) {
  const { rows } = await query(
    `INSERT INTO failure_points (category_id, description, created_from)
     VALUES ($1, $2, $3)
     RETURNING *`,
    [categoryId, description, source],
  );
  return rows[0];
}

/**
 * Add a user-supplied failure point to a category, entering IN_CONVERSATION validation state.
 */
export async function addUserFailurePoint(
  categoryId: string,
  description: string,
): Promise<any> {
  const result = await query(
    `INSERT INTO failure_points (category_id, description, created_from, validation_status, user_added)
     VALUES ($1, $2, 'USER_ADDED', 'IN_CONVERSATION', true)
     RETURNING *`,
    [categoryId, description],
  );
  return result.rows[0];
}

/**
 * Challenge (confirm or dismiss) a failure point via interactive AI conversation.
 * Stores conversation rounds in confirmation_challenges / dismissal_challenges JSONB columns.
 * Returns the AI's next question (or null if satisfied) plus metadata about the round.
 */
export async function challengeFailurePoint(
  fpId: string,
  action: 'confirm' | 'dismiss',
  userResponse: string | undefined,
  incidentContext: string,
): Promise<{
  challenge_question: string | null;
  is_satisfied: boolean;
  cleaned_response: string | null;
  grammar_diff: string | null;
  round_number: number;
}> {
  const fpResult = await query('SELECT * FROM failure_points WHERE id = $1', [fpId]);
  const fp = fpResult.rows[0];
  if (!fp) throw new Error('Failure point not found');

  const isConfirm = action === 'confirm';
  const challengesCol = isConfirm ? 'confirmation_challenges' : 'dismissal_challenges';
  const rounds: Array<{ ai_question: string; user_response: string }> = fp[challengesCol] || [];

  if (userResponse && rounds.length > 0) {
    rounds[rounds.length - 1].user_response = userResponse;
  }

  if (fp.validation_status === 'PENDING') {
    await query('UPDATE failure_points SET validation_status = $1 WHERE id = $2', ['IN_CONVERSATION', fpId]);
  }

  const prompt = buildChallengeUserPrompt({
    fpDescription: fp.description,
    incidentContext,
    action,
    rounds,
    latestResponse: userResponse,
  });

  const aiResponse = await generateStructuredJSON(CHALLENGE_SYSTEM_PROMPT, prompt) as {
    challenge_question: string | null;
    is_satisfied: boolean;
    cleaned_response: string | null;
    grammar_diff: string | null;
  };

  if (aiResponse.challenge_question) {
    rounds.push({ ai_question: aiResponse.challenge_question, user_response: '' });
  }

  await query(`UPDATE failure_points SET ${challengesCol} = $1 WHERE id = $2`, [JSON.stringify(rounds), fpId]);

  if (aiResponse.is_satisfied && aiResponse.cleaned_response) {
    if (isConfirm) {
      await query(
        `UPDATE failure_points SET validation_status = 'CONFIRMED', confirmation_context = $1, user_response = $1 WHERE id = $2`,
        [aiResponse.cleaned_response, fpId],
      );
    } else {
      await query(
        `UPDATE failure_points SET validation_status = 'RULED_OUT', dismissal_justification = $1, user_response = $1 WHERE id = $2`,
        [aiResponse.cleaned_response, fpId],
      );
    }
  }

  const roundNumber = rounds.length;
  if (!isConfirm && roundNumber >= 3 && !aiResponse.is_satisfied) {
    await query(
      `UPDATE failure_points SET flagged_for_review = true, validation_status = 'FLAGGED' WHERE id = $1`,
      [fpId],
    );
    return { ...aiResponse, is_satisfied: true, round_number: roundNumber };
  }

  return { ...aiResponse, round_number: roundNumber };
}

/**
 * Override the challenge conversation — force-confirm or force-dismiss a failure point
 * with a manual reason (e.g., when the user disagrees with the AI's continued probing).
 */
export async function overrideChallenge(
  fpId: string,
  reason: string,
  action: 'confirm' | 'dismiss',
): Promise<void> {
  const status = action === 'confirm' ? 'CONFIRMED' : 'RULED_OUT';
  await query(
    `UPDATE failure_points SET validation_status = $1, dismissal_override = true, dismissal_override_reason = $2 WHERE id = $3`,
    [status, reason, fpId],
  );
}

/**
 * Accept or reject the AI's grammar-cleaned version of the user's response.
 * If rejected, restores the original user text to the confirmation/dismissal context column.
 */
export async function acceptCleanup(
  fpId: string,
  accept: boolean,
  originalResponse: string,
): Promise<any> {
  if (!accept) {
    const fp = await query('SELECT * FROM failure_points WHERE id = $1', [fpId]);
    const isConfirm = fp.rows[0].validation_status === 'CONFIRMED';
    const col = isConfirm ? 'confirmation_context' : 'dismissal_justification';
    await query(`UPDATE failure_points SET ${col} = $1, user_response = $1 WHERE id = $2`, [originalResponse, fpId]);
  }
  const result = await query('SELECT * FROM failure_points WHERE id = $1', [fpId]);
  return result.rows[0];
}

/**
 * Remove a failure point.
 */
export async function removeFailurePoint(failurePointId: string) {
  const { rowCount } = await query(
    `DELETE FROM failure_points WHERE id = $1`,
    [failurePointId],
  );
  return rowCount ?? 0;
}

/**
 * Assign an owner to a fishbone category.
 */
export async function assignCategoryOwner(categoryId: string, ownerId: string) {
  const { rows, rowCount } = await query(
    `UPDATE fishbone_categories
     SET owner_id = $1
     WHERE id = $2
     RETURNING *`,
    [ownerId, categoryId],
  );

  if ((rowCount ?? 0) === 0) return null;
  return rows[0];
}

/**
 * Compute status for a category based on failure points and owner assignment.
 */
function computeStatus(failureCount: number, ownerId: string | null): FishboneStatus {
  if (failureCount === 0) return 'not_investigated';
  if (failureCount > 0 && ownerId) return 'complete';
  if (failureCount > 0 && !ownerId) return 'in_progress';
  return 'not_investigated';
}

// ---------------------------------------------------------------------------
// Context gathering for AI generation
// ---------------------------------------------------------------------------

/**
 * Groups conversation_messages rows by phase, formatting as Q:/A: pairs.
 */
function groupByPhase(
  rows: Array<{ phase: string; role: string; content: string }>,
): string[] {
  const phaseMap = new Map<string, string[]>();

  for (const row of rows) {
    const lines = phaseMap.get(row.phase) ?? [];
    const prefix = row.role === 'user' ? 'Q:' : 'A:';
    lines.push(`${prefix} ${row.content}`);
    phaseMap.set(row.phase, lines);
  }

  const sections: string[] = [];
  for (const [phase, lines] of phaseMap.entries()) {
    sections.push(`${phase}:\n${lines.join('\n')}`);
  }
  return sections;
}

/**
 * Truncates text to a character budget (rough token proxy: 1 token ~= 4 chars).
 * Appends [TRUNCATED] marker when the text is cut.
 */
function truncateToTokenBudget(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return text.slice(0, maxChars) + '\n\n[TRUNCATED]';
}

/**
 * Gathers all relevant context for AI-driven fishbone generation.
 * Pulls the CAPA title/summary plus conversation messages from prior phases,
 * and assembles them into a single prompt-ready string (~3000 token budget).
 */
export async function gatherGenerationContext(capaId: string): Promise<string> {
  // 1. Get incident description
  const capaResult = await query(
    'SELECT title, summary FROM capas WHERE id = $1',
    [capaId],
  );
  const { title, summary } = capaResult.rows[0];

  // 2. Get all conversation messages from prior phases
  const msgResult = await query(
    `SELECT phase, role, content FROM conversation_messages
     WHERE capa_id = $1 AND phase IN (
       'INITIATION', 'FACTS_IMPACT', 'FACTS_INCIDENT', 'IMPACT_ANALYSIS'
     )
     ORDER BY created_at ASC`,
    [capaId],
  );

  // 3. Assemble context sections
  const sections = [
    `INCIDENT: ${title}\n${summary}`,
    ...groupByPhase(msgResult.rows),
  ];

  // 4. Truncate to ~3000 token budget (~12000 chars)
  return truncateToTokenBudget(sections.join('\n\n---\n\n'), 12000);
}

// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// AI generation: idempotency check + bulk insert
// ---------------------------------------------------------------------------

/**
 * Checks how many AI_SUGGESTED failure points already exist for a CAPA.
 * Used for idempotency -- if > 0, skip AI call and return existing data.
 */
export async function checkExistingAIPoints(capaId: string): Promise<number> {
  const { rows } = await query(
    `SELECT COUNT(*)::int AS count
     FROM failure_points
     WHERE category_id IN (
       SELECT id FROM fishbone_categories WHERE capa_id = $1
     )
     AND created_from = 'AI_SUGGESTED'`,
    [capaId],
  );
  return rows[0].count as number;
}

/**
 * Shape of a single failure point inside the AI JSON response.
 */
interface AIFailurePoint {
  description: string;
  ai_question: string;
}

/**
 * Shape of a single category inside the AI JSON response.
 */
interface AICategoryResult {
  standard_6m: string;
  failure_points: AIFailurePoint[];
}

/**
 * Bulk-inserts all failure points from an AI JSON response.
 * Matches each category by (standard_6m, capa_id), inserts with
 * created_from='AI_SUGGESTED', validation_status='PENDING'.
 * Returns the full categories with their failure points via getCategories().
 */
export async function bulkInsertAIPoints(
  capaId: string,
  aiResponse: Record<string, unknown>,
) {
  // Runtime validation: guard against malformed LLM output
  const rawCategories = aiResponse.categories;
  if (!Array.isArray(rawCategories)) {
    throw new Error('AI response missing "categories" array');
  }
  const categories: AICategoryResult[] = [];
  for (const raw of rawCategories) {
    const cat = raw as Record<string, unknown>;
    if (typeof cat.standard_6m !== 'string' || !Array.isArray(cat.failure_points)) {
      throw new Error('Invalid AI category: missing standard_6m or failure_points');
    }
    for (const rawFp of cat.failure_points as unknown[]) {
      if (typeof (rawFp as Record<string, unknown>).description !== 'string') {
        throw new Error('Invalid AI failure point: missing description');
      }
    }
    categories.push(raw as AICategoryResult);
  }

  // Look up existing fishbone_categories for this CAPA
  const { rows: catRows } = await query(
    `SELECT id, standard_6m FROM fishbone_categories WHERE capa_id = $1`,
    [capaId],
  );

  const catMap = new Map<string, string>(); // standard_6m -> id
  for (const row of catRows) {
    catMap.set(row.standard_6m, row.id);
  }

  // Build bulk INSERT values
  const values: unknown[] = [];
  const placeholders: string[] = [];
  let idx = 1;

  for (const cat of categories) {
    const categoryId = catMap.get(cat.standard_6m);
    if (!categoryId) continue; // skip unknown categories

    for (const fp of cat.failure_points) {
      placeholders.push(`($${idx}, $${idx + 1}, $${idx + 2}, $${idx + 3}, $${idx + 4})`);
      values.push(categoryId, fp.description, 'AI_SUGGESTED', 'PENDING', fp.ai_question ?? null);
      idx += 5;
    }
  }

  if (placeholders.length > 0) {
    await query(
      `INSERT INTO failure_points
         (category_id, description, created_from, validation_status, ai_question)
       VALUES ${placeholders.join(', ')}`,
      values,
    );
  }

  // Return the full refreshed category list
  return getCategories(capaId);
}

// ---------------------------------------------------------------------------
// AI regeneration: delete AI_SUGGESTED + re-run generation flow
// ---------------------------------------------------------------------------

/**
 * Deletes all AI_SUGGESTED failure points for a CAPA and re-runs the full
 * AI generation flow. USER_ADDED failure points are NOT touched.
 * Returns the refreshed categories with the newly generated failure points.
 */
export async function regenerateAIPoints(capaId: string) {
  // 1. Delete all AI-suggested failure points for this CAPA's categories
  await query(
    `DELETE FROM failure_points
     WHERE category_id IN (SELECT id FROM fishbone_categories WHERE capa_id = $1)
     AND created_from = 'AI_SUGGESTED'`,
    [capaId],
  );

  // 2. Re-run the same generation flow as the /generate endpoint
  const contextString = await gatherGenerationContext(capaId);
  const userPrompt = buildFishboneUserPrompt({
    incident_description: contextString,
    impact_data: '',
    detection_qa: '',
    diagnosis_qa: '',
    containment_qa: '',
    customer_rescue_qa: '',
  });
  const aiResponse = await generateStructuredJSON(FISHBONE_SYSTEM_PROMPT, userPrompt);

  return bulkInsertAIPoints(capaId, aiResponse);
}

// ---------------------------------------------------------------------------
// Failure point validation
// ---------------------------------------------------------------------------

/**
 * Updates a single failure point's validation_status and optional user_response.
 * Returns the updated row, or null if the failure point was not found.
 */
export async function validateFailurePoint(
  fpId: string,
  status: 'CONFIRMED' | 'RULED_OUT',
  userResponse?: string,
) {
  const { rows } = await query(
    `UPDATE failure_points
     SET validation_status = $1, user_response = $2
     WHERE id = $3
     RETURNING *`,
    [status, userResponse, fpId],
  );

  if (rows.length === 0) return null;
  return rows[0];
}
