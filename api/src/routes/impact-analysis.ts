import { Router } from 'express';
import {
  getMetrics,
  createMetric,
  updateMetric,
  getSignoffs,
  initSignoffs,
  signOff,
  isFullyClosed,
  getKanbanStats,
} from '../services/impact-service';

const router = Router();
router.use((req, res, next) => { if (res.locals.resolvedCapaId) req.params.id = res.locals.resolvedCapaId; next(); });

/* ── Impact Metrics ── */

/** GET /:id/impact — list all impact metrics for a CAPA */
router.get('/:id/impact', async (req, res) => {
  try {
    const metrics = await getMetrics(req.params.id);
    res.json(metrics);
  } catch (err) {
    console.error('Failed to fetch impact metrics:', err);
    res.status(500).json({ error: 'Failed to fetch impact metrics' });
  }
});

/** POST /:id/impact — create a new impact metric */
router.post('/:id/impact', async (req, res) => {
  const { metric_name, before_value, after_value } = req.body;
  if (!metric_name?.trim()) {
    return res.status(400).json({ error: 'metric_name is required' });
  }
  try {
    const metric = await createMetric(req.params.id, {
      metric_name: metric_name.trim(),
      before_value,
      after_value,
    });
    res.status(201).json(metric);
  } catch (err) {
    console.error('Failed to create impact metric:', err);
    res.status(500).json({ error: 'Failed to create impact metric' });
  }
});

/** PATCH /:id/impact/:metricId — update before/after values */
router.patch('/:id/impact/:metricId', async (req, res) => {
  const { before_value, after_value } = req.body;
  try {
    const metric = await updateMetric(req.params.metricId, { before_value, after_value });
    res.json(metric);
  } catch (err) {
    console.error('Failed to update impact metric:', err);
    const message = err instanceof Error ? err.message : 'Failed to update';
    res.status(message === 'Metric not found' ? 404 : 500).json({ error: message });
  }
});

/* ── Closure Signoffs ── */

/** GET /:id/closure — get signoff status + fully-closed flag */
router.get('/:id/closure', async (req, res) => {
  try {
    const [signoffs, fullyClosed] = await Promise.all([
      getSignoffs(req.params.id),
      isFullyClosed(req.params.id),
    ]);
    res.json({ signoffs, fully_closed: fullyClosed });
  } catch (err) {
    console.error('Failed to fetch closure status:', err);
    res.status(500).json({ error: 'Failed to fetch closure status' });
  }
});

/** POST /:id/closure — initialize signoff slots */
router.post('/:id/closure', async (req, res) => {
  try {
    const signoffs = await initSignoffs(req.params.id);
    res.status(201).json(signoffs);
  } catch (err) {
    console.error('Failed to initialize closure:', err);
    res.status(500).json({ error: 'Failed to initialize closure signoffs' });
  }
});

/** POST /:id/closure/:role/sign — record a signature */
router.post('/:id/closure/:role/sign', async (req, res) => {
  const role = req.params.role as any;
  if (!['capa_owner', 'team_lead', 'department_head'].includes(role)) {
    return res.status(400).json({ error: 'role must be capa_owner, team_lead, or department_head' });
  }
  const { signer_id } = req.body;
  try {
    const signoff = await signOff(req.params.id, role, signer_id);
    res.json(signoff);
  } catch (err) {
    console.error('Failed to record signoff:', err);
    const message = err instanceof Error ? err.message : 'Failed to sign';
    res.status(message.includes('not found') || message.includes('already signed') ? 409 : 500)
      .json({ error: message });
  }
});

/* ── Tracking (Kanban) ── */

/** GET /:id/tracking — kanban board stats */
router.get('/:id/tracking', async (req, res) => {
  try {
    const board = await getKanbanStats(req.params.id);
    res.json(board);
  } catch (err) {
    console.error('Failed to fetch tracking stats:', err);
    res.status(500).json({ error: 'Failed to fetch tracking data' });
  }
});

export default router;
