import { query } from '../db/pool';

/* ── Types ── */

export type ActionType = 'DETECTION' | 'PREVENTION';
export type ActionStatus = 'OPEN' | 'IN_PROGRESS' | 'BLOCKED' | 'CLOSED' | 'ESCALATED';

export interface ActionItem {
  id: string;
  capa_id: string;
  action_number: number | null;
  source_five_why_id: string | null;
  type: ActionType;
  action: string;
  owner_id: string | null;
  owner_name?: string; // resolved via JOIN, not a schema column
  due_date: string | null;
  closed_date: string | null;
  evidence_required: string | null;
  evidence_link: string | null;
  status: ActionStatus;
  escalated_to_id: string | null;
  external_task_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateActionInput {
  source_five_why_id?: string;
  type: ActionType;
  action: string;
  owner_id?: string;
  due_date?: string;
  evidence_required?: string;
}

export interface UpdateActionInput {
  action?: string;
  owner_id?: string;
  due_date?: string;
  status?: ActionStatus;
  evidence_link?: string;
}

/* ── Queries ── */

export async function getActions(capaId: string): Promise<ActionItem[]> {
  const { rows } = await query(
    `SELECT a.*, u.name AS owner_name
     FROM action_items a
     LEFT JOIN users u ON a.owner_id = u.id
     WHERE a.capa_id = $1
     ORDER BY a.type ASC, a.created_at ASC`,
    [capaId],
  );
  return rows;
}

export async function getAction(actionId: string): Promise<ActionItem> {
  const { rows, rowCount } = await query(
    `SELECT a.*, u.name AS owner_name
     FROM action_items a
     LEFT JOIN users u ON a.owner_id = u.id
     WHERE a.id = $1`,
    [actionId],
  );
  if (rowCount === 0) throw new Error('Action item not found');
  return rows[0];
}

export async function createAction(
  capaId: string,
  input: CreateActionInput,
): Promise<ActionItem> {
  const { rows } = await query(
    `INSERT INTO action_items (capa_id, source_five_why_id, type, action, owner_id, due_date, original_due_date, evidence_required, action_number)
     VALUES ($1, $2, $3, $4, $5, $6, $6, $7,
       (SELECT COALESCE(MAX(action_number), 0) + 1 FROM action_items WHERE capa_id = $1))
     RETURNING *`,
    [
      capaId,
      input.source_five_why_id ?? null,
      input.type,
      input.action,
      input.owner_id ?? null,
      input.due_date ?? null,
      input.evidence_required ?? null,
    ],
  );
  return rows[0];
}

export async function updateAction(
  actionId: string,
  input: UpdateActionInput,
): Promise<ActionItem> {
  // Build dynamic SET clause from provided fields
  const sets: string[] = [];
  const vals: unknown[] = [];
  let idx = 1;

  if (input.action !== undefined) { sets.push(`action = $${idx++}`); vals.push(input.action); }
  if (input.owner_id !== undefined) { sets.push(`owner_id = $${idx++}`); vals.push(input.owner_id); }
  if (input.due_date !== undefined) {
    sets.push(`due_date = $${idx++}`); vals.push(input.due_date);
    // Set original_due_date only if not already set (first time a due date is assigned)
    sets.push(`original_due_date = COALESCE(original_due_date, $${idx++})`); vals.push(input.due_date);
  }
  if (input.status !== undefined) { sets.push(`status = $${idx++}`); vals.push(input.status); }
  if (input.evidence_link !== undefined) { sets.push(`evidence_link = $${idx++}`); vals.push(input.evidence_link); }

  if (sets.length === 0) throw new Error('No fields to update');

  sets.push(`updated_at = NOW()`);
  vals.push(actionId);

  const { rows, rowCount } = await query(
    `UPDATE action_items SET ${sets.join(', ')} WHERE id = $${idx} RETURNING *`,
    vals,
  );
  if (rowCount === 0) throw new Error('Action item not found');
  return rows[0];
}

export async function escalateAction(
  actionId: string,
  escalatedToId: string,
): Promise<ActionItem> {
  const { rows, rowCount } = await query(
    `UPDATE action_items
     SET status = 'ESCALATED', escalated_to_id = $1, updated_at = NOW()
     WHERE id = $2
     RETURNING *`,
    [escalatedToId, actionId],
  );
  if (rowCount === 0) throw new Error('Action item not found');
  return rows[0];
}

/** Seed default action items from completed 5-Why chains */
export async function seedActionsFromWhyChains(capaId: string): Promise<ActionItem[]> {
  // Check if actions already exist
  const existing = await getActions(capaId);
  if (existing.length > 0) return existing;

  // Get completed 5-Why chains with root causes
  const { rows: chains } = await query(
    `SELECT id, category, root_cause FROM five_why_chains
     WHERE capa_id = $1 AND status = 'COMPLETE' AND root_cause IS NOT NULL`,
    [capaId],
  );

  const created: ActionItem[] = [];
  for (const chain of chains) {
    // One DETECTION + one PREVENTION per root cause
    const detection = await createAction(capaId, {
      source_five_why_id: chain.id,
      type: 'DETECTION',
      action: `Detection action for: ${chain.root_cause}`,
    });
    const prevention = await createAction(capaId, {
      source_five_why_id: chain.id,
      type: 'PREVENTION',
      action: `Prevention action for: ${chain.root_cause}`,
    });
    created.push(detection, prevention);
  }
  return created;
}
