import { query } from '../db/pool';

/* ── Types ── */

export type SignoffRole = 'capa_owner' | 'team_lead' | 'department_head';

export interface ImpactMetric {
  id: string;
  capa_id: string;
  metric_name: string;
  before_value: number | null;
  after_value: number | null;
  pct_change: number | null;
  created_at: string;
}

export interface ClosureSignoff {
  id: string;
  capa_id: string;
  signer_id: string | null;
  role: SignoffRole;
  signed_at: string | null;
  created_at: string;
}

export interface CreateMetricInput {
  metric_name: string;
  before_value?: number;
  after_value?: number;
}

export interface UpdateMetricInput {
  before_value?: number;
  after_value?: number;
}

/* ── Impact Metrics ── */

export async function getMetrics(capaId: string): Promise<ImpactMetric[]> {
  const { rows } = await query(
    `SELECT * FROM impact_analyses WHERE capa_id = $1 ORDER BY created_at ASC`,
    [capaId],
  );
  return rows;
}

export async function createMetric(
  capaId: string,
  input: CreateMetricInput,
): Promise<ImpactMetric> {
  const before = input.before_value ?? null;
  const after = input.after_value ?? null;
  const pct = (before !== null && after !== null && before !== 0)
    ? Math.round(((after - before) / before) * 10000) / 100
    : null;

  const { rows } = await query(
    `INSERT INTO impact_analyses (capa_id, metric_name, before_value, after_value, pct_change)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [capaId, input.metric_name, before, after, pct],
  );
  return rows[0];
}

export async function updateMetric(
  metricId: string,
  input: UpdateMetricInput,
): Promise<ImpactMetric> {
  // Fetch current values to compute pct_change
  const { rows: current, rowCount } = await query(
    `SELECT before_value, after_value FROM impact_analyses WHERE id = $1`,
    [metricId],
  );
  if (rowCount === 0) throw new Error('Metric not found');

  const before = input.before_value ?? current[0].before_value;
  const after = input.after_value ?? current[0].after_value;
  const pct = (before !== null && after !== null && before !== 0)
    ? Math.round(((after - before) / before) * 10000) / 100
    : null;

  const { rows } = await query(
    `UPDATE impact_analyses
     SET before_value = $1, after_value = $2, pct_change = $3
     WHERE id = $4
     RETURNING *`,
    [before, after, pct, metricId],
  );
  return rows[0];
}

/* ── Closure Signoffs ── */

export async function getSignoffs(capaId: string): Promise<ClosureSignoff[]> {
  const { rows } = await query(
    `SELECT * FROM closure_signoffs WHERE capa_id = $1 ORDER BY created_at ASC`,
    [capaId],
  );
  return rows;
}

/** Initialize the 3 required signoff slots if they don't exist */
export async function initSignoffs(capaId: string): Promise<ClosureSignoff[]> {
  const existing = await getSignoffs(capaId);
  if (existing.length > 0) return existing;

  const roles: SignoffRole[] = ['capa_owner', 'team_lead', 'department_head'];
  const created: ClosureSignoff[] = [];

  for (const role of roles) {
    const { rows } = await query(
      `INSERT INTO closure_signoffs (capa_id, role) VALUES ($1, $2) RETURNING *`,
      [capaId, role],
    );
    created.push(rows[0]);
  }
  return created;
}

/** Record a signature for a role */
export async function signOff(
  capaId: string,
  role: SignoffRole,
  signerId?: string,
): Promise<ClosureSignoff> {
  // Ensure signoff slot exists
  await initSignoffs(capaId);

  const { rows, rowCount } = await query(
    `UPDATE closure_signoffs
     SET signer_id = $1, signed_at = NOW()
     WHERE capa_id = $2 AND role = $3 AND signed_at IS NULL
     RETURNING *`,
    [signerId ?? null, capaId, role],
  );
  if (rowCount === 0) throw new Error('Signoff slot not found or already signed');
  return rows[0];
}

/** Check if all 3 roles have signed */
export async function isFullyClosed(capaId: string): Promise<boolean> {
  const signoffs = await getSignoffs(capaId);
  return signoffs.length === 3 && signoffs.every(s => s.signed_at !== null);
}

/* ── Tracking helpers (Kanban uses action_items status) ── */

export interface KanbanBoard {
  todo: number;
  in_progress: number;
  blocked: number;
  done: number;
  escalated: number;
}

export async function getKanbanStats(capaId: string): Promise<KanbanBoard> {
  const { rows } = await query(
    `SELECT
       COUNT(*) FILTER (WHERE status = 'OPEN') as todo,
       COUNT(*) FILTER (WHERE status = 'IN_PROGRESS') as in_progress,
       COUNT(*) FILTER (WHERE status = 'BLOCKED') as blocked,
       COUNT(*) FILTER (WHERE status = 'CLOSED') as done,
       COUNT(*) FILTER (WHERE status = 'ESCALATED') as escalated
     FROM action_items WHERE capa_id = $1`,
    [capaId],
  );
  const r = rows[0] || {};
  return {
    todo: Number(r.todo || 0),
    in_progress: Number(r.in_progress || 0),
    blocked: Number(r.blocked || 0),
    done: Number(r.done || 0),
    escalated: Number(r.escalated || 0),
  };
}
