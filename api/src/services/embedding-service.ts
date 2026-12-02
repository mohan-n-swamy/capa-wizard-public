import { query } from '../db/pool';

// ── Types ──────────────────────────────────────────────────────────

export interface EmbeddingJob {
  id: string;
  capa_id: string;
  trigger_type: 'auto' | 'submit' | 'backfill' | 'manual';
  status: 'pending' | 'processing' | 'completed' | 'failed';
  error: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface SimilarCapa {
  id: string;
  capa_number: string;
  title: string;
  department: string;
  status: string;
  similarity: number;
}

// ── Local Embedding Model (Transformers.js) ───────────────────────
// Model: Xenova/all-MiniLM-L6-v2 (384 dimensions)
// Runs locally via ONNX Runtime — no API key needed.
// ~80MB model downloaded on first use, cached in ~/.cache/

let embeddingPipeline: any = null;

async function getEmbeddingPipeline(): Promise<any> {
  if (!embeddingPipeline) {
    // Dynamic import — @xenova/transformers is ESM-first
    const { pipeline } = await import('@xenova/transformers');
    console.log('[embed] Loading local embedding model (first run downloads ~80MB)...');
    embeddingPipeline = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2');
    console.log('[embed] Embedding model loaded: Xenova/all-MiniLM-L6-v2 (384 dims)');
  }
  return embeddingPipeline;
}

// ── Core Functions ─────────────────────────────────────────────────

/**
 * Concatenate ALL phase data for a CAPA into a single text block.
 * This composite text captures the full investigation for semantic embedding.
 */
export async function buildEmbeddingText(capaId: string): Promise<string> {
  const sections: string[] = [];

  // 1. Core CAPA fields
  const { rows: [capa] } = await query(
    `SELECT title, department, summary, other_impact, root_causes
     FROM capas WHERE id = $1`,
    [capaId]
  );
  if (!capa) throw new Error(`CAPA ${capaId} not found`);

  sections.push(`Title: ${capa.title}`);
  sections.push(`Department: ${capa.department}`);
  if (capa.summary) sections.push(`Summary: ${capa.summary}`);
  if (capa.other_impact) sections.push(`Impact: ${capa.other_impact}`);
  if (capa.root_causes) {
    const causes = typeof capa.root_causes === 'string'
      ? JSON.parse(capa.root_causes) : capa.root_causes;
    if (Array.isArray(causes) && causes.length > 0) {
      sections.push(`Root Causes: ${causes.join('; ')}`);
    }
  }

  // 2. Incident questions (phase 1 data)
  const { rows: questions } = await query(
    `SELECT cluster, question, answer FROM incident_questions
     WHERE capa_id = $1 ORDER BY cluster, sort_order`,
    [capaId]
  );
  if (questions.length > 0) {
    const grouped = questions.reduce((acc: Record<string, string[]>, q) => {
      const key = q.cluster || 'general';
      if (!acc[key]) acc[key] = [];
      acc[key].push(`Q: ${q.question} A: ${q.answer || 'N/A'}`);
      return acc;
    }, {});
    for (const [cluster, qas] of Object.entries(grouped)) {
      sections.push(`Incident (${cluster}): ${qas.join(' | ')}`);
    }
  }

  // 3. Fishbone categories + failure points (phase 4)
  const { rows: fishbone } = await query(
    `SELECT fc.name AS category, fp.description
     FROM fishbone_categories fc
     LEFT JOIN failure_points fp ON fp.category_id = fc.id
     WHERE fc.capa_id = $1
     ORDER BY fc.name`,
    [capaId]
  );
  if (fishbone.length > 0) {
    const byCategory = fishbone.reduce((acc: Record<string, string[]>, f) => {
      if (!acc[f.category]) acc[f.category] = [];
      if (f.description) acc[f.category].push(f.description);
      return acc;
    }, {});
    for (const [cat, descs] of Object.entries(byCategory)) {
      sections.push(`Fishbone (${cat}): ${descs.join('; ')}`);
    }
  }

  // 4. Five-why chains + entries (phase 5)
  const { rows: chains } = await query(
    `SELECT fwc.id, fwc.problem_statement, fwc.root_cause,
            we.question, we.answer, we.revised_answer
     FROM five_why_chains fwc
     LEFT JOIN why_entries we ON we.chain_id = fwc.id
     WHERE fwc.capa_id = $1
     ORDER BY fwc.created_at, we.sequence`,
    [capaId]
  );
  if (chains.length > 0) {
    const byChain = new Map<string, { problem: string; root: string | null; entries: string[] }>();
    for (const row of chains) {
      if (!byChain.has(row.id)) {
        byChain.set(row.id, { problem: row.problem_statement, root: row.root_cause, entries: [] });
      }
      if (row.question) {
        const answer = row.revised_answer || row.answer || 'N/A';
        byChain.get(row.id)!.entries.push(`Why: ${row.question} → ${answer}`);
      }
    }
    for (const chain of byChain.values()) {
      let text = `5-Why: ${chain.problem}`;
      if (chain.entries.length > 0) text += ` | ${chain.entries.join(' | ')}`;
      if (chain.root) text += ` | Root Cause: ${chain.root}`;
      sections.push(text);
    }
  }

  // 5. Action items (phase 6)
  const { rows: actions } = await query(
    `SELECT action, type, evidence_required FROM action_items
     WHERE capa_id = $1 ORDER BY created_at`,
    [capaId]
  );
  if (actions.length > 0) {
    const texts = actions.map(a =>
      `${a.type}: ${a.action}${a.evidence_required ? ` (evidence: ${a.evidence_required})` : ''}`
    );
    sections.push(`Actions: ${texts.join(' | ')}`);
  }

  // 6. Bar raiser reviews (phase 7)
  const { rows: reviews } = await query(
    `SELECT u.name AS reviewer_name, brr.decision, brr.comments
     FROM bar_raiser_reviews brr
     LEFT JOIN users u ON brr.reviewer_id = u.id
     WHERE brr.capa_id = $1 ORDER BY brr.created_at`,
    [capaId]
  );
  if (reviews.length > 0) {
    const texts = reviews.map(r =>
      `${r.reviewer_name}: ${r.decision}${r.comments ? ` — ${r.comments}` : ''}`
    );
    sections.push(`Reviews: ${texts.join(' | ')}`);
  }

  // 7. Impact analyses (phase 9)
  const { rows: impacts } = await query(
    `SELECT metric_name, before_value, after_value FROM impact_analyses
     WHERE capa_id = $1`,
    [capaId]
  );
  if (impacts.length > 0) {
    const texts = impacts.map(i =>
      `${i.metric_name}: ${i.before_value} → ${i.after_value}`
    );
    sections.push(`Impact: ${texts.join(' | ')}`);
  }

  // 8. Conversation messages (AI chat content, phase-tagged)
  const { rows: messages } = await query(
    `SELECT phase, content FROM conversation_messages
     WHERE capa_id = $1 AND role = 'AI'
     ORDER BY created_at LIMIT 20`,
    [capaId]
  );
  if (messages.length > 0) {
    // Take first 500 chars of each to avoid blowing up the text
    const texts = messages.map(m => m.content?.substring(0, 500) || '');
    sections.push(`AI Analysis: ${texts.join(' ')}`);
  }

  // 9. Timeline events
  const { rows: events } = await query(
    `SELECT description FROM timeline_events
     WHERE capa_id = $1 ORDER BY event_time`,
    [capaId]
  );
  if (events.length > 0) {
    sections.push(`Timeline: ${events.map(e => e.description).join('; ')}`);
  }

  return sections.join('\n\n');
}

/**
 * Generate a 384-dim embedding vector via local Transformers.js model.
 * Model: Xenova/all-MiniLM-L6-v2 (ONNX, runs in-process).
 * Max token length ~256 tokens — we truncate input to ~2000 chars to stay safe.
 */
export async function generateEmbedding(text: string): Promise<number[]> {
  const extractor = await getEmbeddingPipeline();

  // MiniLM-L6-v2 has a 256 token limit; truncate long text conservatively
  const truncated = text.length > 2000 ? text.substring(0, 2000) : text;

  const output = await extractor(truncated, { pooling: 'mean', normalize: true });

  // output.data is a Float32Array — convert to plain number[]
  return Array.from(output.data as Float32Array);
}

/**
 * Build text → generate embedding → store in DB.
 * Returns the embedding vector for further use.
 */
export async function embedCapa(
  capaId: string,
  triggerType: 'auto' | 'submit' | 'backfill' | 'manual'
): Promise<number[]> {
  const text = await buildEmbeddingText(capaId);
  const embedding = await generateEmbedding(text);

  // pgvector expects the vector as a string like '[0.1,0.2,...]'
  const vectorStr = `[${embedding.join(',')}]`;

  await query(
    `UPDATE capas
     SET embedding = $1::vector, embedding_updated_at = NOW()
     WHERE id = $2`,
    [vectorStr, capaId]
  );

  console.log(`[embed] CAPA ${capaId} embedded (${triggerType}), ${text.length} chars, ${embedding.length} dims`);
  return embedding;
}

/**
 * Find CAPAs similar to the given one using pgvector cosine distance.
 * Lower distance = more similar. Threshold filters out weak matches.
 */
export async function findSimilar(
  capaId: string,
  limit = 5,
  threshold = 0.75
): Promise<SimilarCapa[]> {
  // cosine distance: 0 = identical, 2 = opposite
  // similarity = 1 - distance, so threshold 0.75 means distance < 0.25
  const maxDistance = 1 - threshold;

  const { rows } = await query(
    `SELECT c.id, c.capa_number, c.title, c.department, c.status,
            1 - (c.embedding <=> (SELECT embedding FROM capas WHERE id = $1)) AS similarity
     FROM capas c
     WHERE c.id != $1
       AND c.embedding IS NOT NULL
       AND (c.embedding <=> (SELECT embedding FROM capas WHERE id = $1)) < $2
     ORDER BY c.embedding <=> (SELECT embedding FROM capas WHERE id = $1)
     LIMIT $3`,
    [capaId, maxDistance, limit]
  );

  return rows.map(r => ({
    ...r,
    similarity: parseFloat(Number(r.similarity).toFixed(3)),
  }));
}

// ── Background Queue ───────────────────────────────────────────────

/**
 * Add a CAPA to the embedding queue. Deduplicates pending jobs.
 */
export async function queueEmbedding(
  capaId: string,
  triggerType: 'auto' | 'submit' | 'backfill' | 'manual'
): Promise<string> {
  // Skip if there's already a pending job for this CAPA
  const { rows: existing } = await query(
    `SELECT id FROM embedding_jobs
     WHERE capa_id = $1 AND status = 'pending'
     LIMIT 1`,
    [capaId]
  );
  if (existing.length > 0) return existing[0].id;

  const { rows: [job] } = await query(
    `INSERT INTO embedding_jobs (capa_id, trigger_type)
     VALUES ($1, $2)
     RETURNING id`,
    [capaId, triggerType]
  );

  console.log(`[embed-queue] Queued CAPA ${capaId} (${triggerType})`);
  // Kick the processor in case it's idle
  processNextJob();
  return job.id;
}

let processingActive = false;

/**
 * Process the next pending job. Runs one at a time, 1s delay between jobs.
 */
async function processNextJob(): Promise<void> {
  if (processingActive) return; // Already running
  processingActive = true;

  try {
    while (true) {
      // Claim the oldest pending job
      const { rows: [job] } = await query(
        `UPDATE embedding_jobs
         SET status = 'processing'
         WHERE id = (
           SELECT id FROM embedding_jobs
           WHERE status = 'pending'
           ORDER BY created_at
           LIMIT 1
           FOR UPDATE SKIP LOCKED
         )
         RETURNING id, capa_id, trigger_type`,
        []
      );

      if (!job) break; // No more pending jobs

      try {
        await embedCapa(job.capa_id, job.trigger_type);
        await query(
          `UPDATE embedding_jobs SET status = 'completed', completed_at = NOW() WHERE id = $1`,
          [job.id]
        );
      } catch (err: any) {
        console.error(`[embed-queue] Failed CAPA ${job.capa_id}:`, err.message);
        await query(
          `UPDATE embedding_jobs SET status = 'failed', error = $2, completed_at = NOW() WHERE id = $1`,
          [job.id, err.message?.substring(0, 500)]
        );
      }

      // 1s delay between jobs to space out CPU-intensive inference
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  } finally {
    processingActive = false;
  }
}

/**
 * Start the background queue processor. Call once at app startup.
 * Picks up any pending jobs left from a previous crash.
 */
export async function startQueueProcessor(): Promise<void> {
  // Reset any stale 'processing' jobs back to 'pending' (from crash recovery)
  const { rowCount } = await query(
    `UPDATE embedding_jobs SET status = 'pending'
     WHERE status = 'processing'`,
    []
  );
  if (rowCount && rowCount > 0) {
    console.log(`[embed-queue] Recovered ${rowCount} stale jobs`);
  }

  console.log('[embed-queue] Queue processor started');
  processNextJob();
}

/**
 * Queue all submitted CAPAs for re-embedding. Used for backfill.
 */
export async function backfillEmbeddings(): Promise<number> {
  const { rows } = await query(
    `SELECT id FROM capas
     WHERE status IN ('GATHERING_FACTS', 'FISHBONE', 'FIVE_WHYS', 'DESIGNING_ACTIONS', 'IN_REVIEW', 'TRACKING', 'MEASURING_IMPACT', 'CLOSED_EFFECTIVE', 'CLOSED_FOLLOWUP')
       AND (embedding IS NULL OR embedding_updated_at < updated_at)`,
    []
  );

  for (const row of rows) {
    await queueEmbedding(row.id, 'backfill');
  }

  console.log(`[embed-queue] Backfill queued ${rows.length} CAPAs`);
  return rows.length;
}
