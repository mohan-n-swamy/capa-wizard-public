import { Router } from 'express';
import {
  getActions,
  getAction,
  createAction,
  updateAction,
  escalateAction,
  seedActionsFromWhyChains,
} from '../services/action-service';

const router = Router();
router.use((req, res, next) => { if (res.locals.resolvedCapaId) req.params.id = res.locals.resolvedCapaId; next(); });

/** GET /:id/actions — list all action items for a CAPA (seeds from 5-Why if empty) */
router.get('/:id/actions', async (req, res) => {
  try {
    const items = await seedActionsFromWhyChains(req.params.id);
    res.json(items);
  } catch (err) {
    console.error('Failed to fetch actions:', err);
    res.status(500).json({ error: 'Failed to fetch action items' });
  }
});

/** POST /:id/actions — create a new action item */
router.post('/:id/actions', async (req, res) => {
  const { type, action, source_five_why_id, owner_id, due_date, evidence_required } = req.body;
  if (!type || !action?.trim()) {
    return res.status(400).json({ error: 'type and action are required' });
  }
  if (!['DETECTION', 'PREVENTION'].includes(type)) {
    return res.status(400).json({ error: 'type must be DETECTION or PREVENTION' });
  }
  try {
    const item = await createAction(req.params.id, {
      type,
      action: action.trim(),
      source_five_why_id,
      owner_id,
      due_date,
      evidence_required,
    });
    res.status(201).json(item);
  } catch (err) {
    console.error('Failed to create action:', err);
    res.status(500).json({ error: 'Failed to create action item' });
  }
});

/** PATCH /:id/actions/:actionId — update an action item */
router.patch('/:id/actions/:actionId', async (req, res) => {
  const { action, owner_id, due_date, status, evidence_link } = req.body;
  try {
    const item = await updateAction(req.params.actionId, {
      action,
      owner_id,
      due_date,
      status,
      evidence_link,
    });
    res.json(item);
  } catch (err) {
    console.error('Failed to update action:', err);
    const message = err instanceof Error ? err.message : 'Failed to update';
    const code = message === 'Action item not found' ? 404
      : message === 'No fields to update' ? 400
      : 500;
    res.status(code).json({ error: message });
  }
});

/** POST /:id/actions/:actionId/escalate — escalate a blocked action */
router.post('/:id/actions/:actionId/escalate', async (req, res) => {
  const { escalated_to_id } = req.body;
  if (!escalated_to_id?.trim()) {
    return res.status(400).json({ error: 'escalated_to_id is required' });
  }
  try {
    const item = await escalateAction(req.params.actionId, escalated_to_id.trim());
    res.json(item);
  } catch (err) {
    console.error('Failed to escalate action:', err);
    const message = err instanceof Error ? err.message : 'Failed to escalate';
    res.status(message === 'Action item not found' ? 404 : 500).json({ error: message });
  }
});

export default router;
