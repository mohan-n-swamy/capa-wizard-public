import { Router } from 'express';
import { query } from '../db/pool';
import { updateAction } from '../services/action-service';

const router = Router();

/**
 * GET /api/tracking/actions
 * All action items across all CAPAs the user can see,
 * with CAPA metadata joined. Optional filters: ?capaId=&userId=&status=
 */
router.get('/actions', async (req, res) => {
  const { capaId, userId, status } = req.query;

  const conditions: string[] = [];
  const params: unknown[] = [];
  let idx = 1;

  if (capaId) {
    conditions.push(`ai.capa_id = $${idx++}`);
    params.push(capaId);
  }
  if (userId) {
    conditions.push(`ai.owner_id = $${idx++}`);
    params.push(userId);
  }
  if (status) {
    conditions.push(`ai.status = $${idx++}`);
    params.push(status);
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  try {
    const { rows } = await query(
      `SELECT
         ai.id, ai.capa_id, ai.type, ai.action, ai.status,
         ai.action_number, ai.original_due_date,
         ai.owner_id, ai.due_date, ai.closed_date,
         ai.evidence_required, ai.evidence_link,
         ai.source_five_why_id, ai.escalated_to_id,
         ai.external_task_id, ai.created_at, ai.updated_at,
         u.name  AS owner_name,
         c.capa_number, c.title AS capa_title,
         c.department, c.current_phase AS capa_phase
       FROM action_items ai
       JOIN capas c ON c.id = ai.capa_id
       LEFT JOIN users u ON u.id = ai.owner_id
       ${where}
       ORDER BY
         CASE ai.status WHEN 'BLOCKED' THEN 0 WHEN 'IN_PROGRESS' THEN 1 WHEN 'OPEN' THEN 2 ELSE 3 END,
         ai.due_date ASC NULLS LAST,
         ai.created_at DESC`,
      params,
    );
    res.json(rows);
  } catch (err) {
    console.error('Failed to fetch global actions:', err);
    res.status(500).json({ error: 'Failed to fetch actions' });
  }
});

/**
 * GET /api/tracking/filters
 * Returns unique CAPAs and owners that have action items — used to populate filter dropdowns.
 */
router.get('/filters', async (req, res) => {
  try {
    const [capasRes, ownersRes] = await Promise.all([
      query(
        `SELECT DISTINCT c.id, c.capa_number, c.title
         FROM action_items ai JOIN capas c ON c.id = ai.capa_id
         ORDER BY c.capa_number DESC`,
      ),
      query(
        `SELECT DISTINCT u.id, u.name, u.email
         FROM action_items ai JOIN users u ON u.id = ai.owner_id
         WHERE ai.owner_id IS NOT NULL
         ORDER BY u.name`,
      ),
    ]);
    res.json({ capas: capasRes.rows, owners: ownersRes.rows });
  } catch (err) {
    console.error('Failed to fetch tracking filters:', err);
    res.status(500).json({ error: 'Failed to fetch filters' });
  }
});

/**
 * PATCH /api/tracking/actions/:actionId — update status (or other fields) globally
 */
router.patch('/actions/:actionId', async (req, res) => {
  const { status, owner_id, due_date } = req.body;
  try {
    const item = await updateAction(req.params.actionId, { status, owner_id, due_date });
    res.json(item);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to update';
    const code = message === 'Action item not found' ? 404 : message === 'No fields to update' ? 400 : 500;
    res.status(code).json({ error: message });
  }
});

export default router;
