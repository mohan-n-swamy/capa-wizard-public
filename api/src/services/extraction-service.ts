import { query, pool } from '../db/pool';
import type { CAPAPhase } from '../ai/types';

export async function applyExtractedData(
  capaId: string,
  phase: CAPAPhase,
  extracted: Record<string, unknown>,
): Promise<{ fieldsWritten: string[]; errors: string[] }> {
  switch (phase) {
    case 'INITIATION':
      return applyInitiationData(capaId, extracted);
    case 'FACTS_IMPACT':
      return applyFactsImpactData(capaId, extracted);
    case 'FACTS_INCIDENT':
      return applyFactsIncidentData(capaId, extracted);
    default:
      return { fieldsWritten: [], errors: [] };
  }
}

// ── INITIATION phase: title, incident_date, department, line_head_id ──

async function applyInitiationData(
  capaId: string,
  data: Record<string, unknown>,
): Promise<{ fieldsWritten: string[]; errors: string[] }> {
  const fieldsWritten: string[] = [];
  const errors: string[] = [];
  const updates: string[] = [];
  const params: unknown[] = [];
  let idx = 1;

  // Direct fields
  for (const field of ['title', 'incident_date', 'department'] as const) {
    const value = data[field];
    if (value != null && value !== '') {
      updates.push(`${field} = COALESCE(${field}, $${idx++})`);
      params.push(value);
      fieldsWritten.push(field);
    }
  }

  // line_head_name → resolve to UUID
  const lineHeadName = data.line_head_name;
  if (lineHeadName && typeof lineHeadName === 'string') {
    const userId = await resolveUserByName(lineHeadName);
    if (userId) {
      updates.push(`line_head_id = COALESCE(line_head_id, $${idx++})`);
      params.push(userId);
      fieldsWritten.push('line_head_id');
    } else {
      errors.push(`Could not resolve line head "${lineHeadName}" to a user`);
    }
  }

  if (updates.length > 0) {
    updates.push('updated_at = NOW()');
    params.push(capaId);
    await query(
      `UPDATE capas SET ${updates.join(', ')} WHERE id = $${idx}`,
      params,
    );
  }

  return { fieldsWritten, errors };
}

// ── FACTS_IMPACT phase: customers_affected, durations, monetary, etc. ──

async function applyFactsImpactData(
  capaId: string,
  data: Record<string, unknown>,
): Promise<{ fieldsWritten: string[]; errors: string[] }> {
  const fieldsWritten: string[] = [];
  const updates: string[] = [];
  const params: unknown[] = [];
  let idx = 1;

  const fields = [
    'customers_affected', 'duration_start', 'duration_end',
    'detection_time', 'monetary_impact', 'sla_breaches', 'other_impact',
  ];

  for (const field of fields) {
    const value = data[field];
    if (value != null && value !== '') {
      updates.push(`${field} = COALESCE(${field}, $${idx++})`);
      params.push(value);
      fieldsWritten.push(field);
    }
  }

  if (updates.length > 0) {
    updates.push('updated_at = NOW()');
    params.push(capaId);
    await query(
      `UPDATE capas SET ${updates.join(', ')} WHERE id = $${idx}`,
      params,
    );
  }

  return { fieldsWritten, errors: [] };
}

// ── FACTS_INCIDENT phase: write to incident_questions table ──

async function applyFactsIncidentData(
  capaId: string,
  data: Record<string, unknown>,
): Promise<{ fieldsWritten: string[]; errors: string[] }> {
  // Runtime validation: guard against malformed LLM extraction output
  const rawAnswers = (data as Record<string, unknown>).answers;
  if (!rawAnswers || !Array.isArray(rawAnswers) || rawAnswers.length === 0) {
    return { fieldsWritten: [], errors: [] };
  }
  const answers: Array<{ cluster: string; question: string; answer: string }> = [];
  for (const raw of rawAnswers) {
    const a = raw as Record<string, unknown>;
    if (typeof a.cluster !== 'string' || typeof a.question !== 'string' || typeof a.answer !== 'string') {
      continue; // Skip malformed entries rather than crash
    }
    answers.push({ cluster: a.cluster, question: a.question, answer: a.answer });
  }
  if (answers.length === 0) {
    return { fieldsWritten: [], errors: [] };
  }

  // Ensure seed questions exist
  const { rows: existing } = await query(
    `SELECT id, cluster, question, answer FROM incident_questions WHERE capa_id = $1 ORDER BY sort_order`,
    [capaId],
  );

  // If no seed questions exist, seed them first (advisory lock prevents double-seeding)
  if (existing.length === 0) {
    const seedClient = await pool.connect();
    try {
      await seedClient.query('BEGIN');
      await seedClient.query("SELECT pg_advisory_xact_lock(hashtext($1 || '-incident-seed'))", [capaId]);

      // Re-check under lock — another request may have seeded while we waited
      const { rows: recheck } = await query(
        'SELECT COUNT(*)::int AS count FROM incident_questions WHERE capa_id = $1',
        [capaId],
      );

      if (recheck[0].count === 0) {
        const { SEED_QUESTIONS } = await import('../routes/incident-questions');
        const values: unknown[] = [];
        const placeholders: string[] = [];
        let pIdx = 1;
        SEED_QUESTIONS.forEach((q: { cluster: string; question: string; is_action_generator: boolean }, sortOrder: number) => {
          placeholders.push(`($${pIdx}, $${pIdx + 1}, $${pIdx + 2}, $${pIdx + 3}, $${pIdx + 4})`);
          values.push(capaId, q.cluster, q.question, q.is_action_generator, sortOrder);
          pIdx += 5;
        });
        await query(
          `INSERT INTO incident_questions (capa_id, cluster, question, is_action_generator, sort_order) VALUES ${placeholders.join(', ')}`,
          values,
        );
      }

      await seedClient.query('COMMIT');

      // Re-fetch after seeding (or after confirming another request seeded)
      const { rows: seeded } = await query(
        `SELECT id, cluster, question, answer FROM incident_questions WHERE capa_id = $1 ORDER BY sort_order`,
        [capaId],
      );
      existing.length = 0;
      existing.push(...seeded);
    } catch (seedErr) {
      await seedClient.query('ROLLBACK').catch(() => {});
      return { fieldsWritten: [], errors: ['Failed to seed incident questions'] };
    } finally {
      seedClient.release();
    }
  }

  const fieldsWritten: string[] = [];
  const errors: string[] = [];

  for (const extracted of answers) {
    // Find first unanswered question in the matching cluster
    const candidates = existing.filter(
      (q: { cluster: string; answer: string | null }) =>
        q.cluster === extracted.cluster && !q.answer,
    );

    if (candidates.length > 0) {
      await query(
        `UPDATE incident_questions SET answer = $1 WHERE id = $2`,
        [extracted.answer, candidates[0].id],
      );
      // Mark as answered in our local copy to avoid double-writes
      candidates[0].answer = extracted.answer;
      fieldsWritten.push(`${extracted.cluster}:${candidates[0].id}`);
    } else {
      errors.push(`No unanswered question in cluster "${extracted.cluster}"`);
    }
  }

  return { fieldsWritten, errors };
}

// ── Helper: resolve user name to UUID ──

async function resolveUserByName(name: string): Promise<string | null> {
  const { rows } = await query(
    `SELECT id FROM users WHERE name ILIKE $1 LIMIT 1`,
    [`%${name}%`],
  );
  return rows.length > 0 ? rows[0].id : null;
}
