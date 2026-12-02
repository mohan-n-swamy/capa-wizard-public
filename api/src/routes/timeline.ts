import { Router } from 'express';
import { query } from '../db/pool';

const router = Router();
router.use((req, res, next) => { if (res.locals.resolvedCapaId) req.params.id = res.locals.resolvedCapaId; next(); });

// GET /api/capas/:id/timeline
router.get('/:id/timeline', async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT id, capa_id, event_time, description, sort_order, created_at
       FROM timeline_events
       WHERE capa_id = $1
       ORDER BY event_time ASC, sort_order ASC`,
      [req.params.id],
    );
    res.json(rows);
  } catch (err) {
    console.error('Failed to fetch timeline:', err);
    res.status(500).json({ error: 'Failed to fetch timeline events' });
  }
});

// POST /api/capas/:id/timeline
router.post('/:id/timeline', async (req, res) => {
  const { event_time, description } = req.body;

  if (!description?.trim()) {
    return res.status(400).json({ error: 'Description is required' });
  }

  try {
    // Get next sort_order
    const { rows: maxRows } = await query(
      `SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order
       FROM timeline_events WHERE capa_id = $1`,
      [req.params.id],
    );

    const { rows } = await query(
      `INSERT INTO timeline_events (capa_id, event_time, description, sort_order)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [req.params.id, event_time || null, description.trim(), maxRows[0].next_order],
    );

    res.status(201).json(rows[0]);
  } catch (err) {
    console.error('Failed to create timeline event:', err);
    res.status(500).json({ error: 'Failed to create timeline event' });
  }
});

// DELETE /api/capas/:id/timeline/:eventId
router.delete('/:id/timeline/:eventId', async (req, res) => {
  try {
    const { rowCount } = await query(
      `DELETE FROM timeline_events WHERE id = $1 AND capa_id = $2`,
      [req.params.eventId, req.params.id],
    );

    if (rowCount === 0) {
      return res.status(404).json({ error: 'Timeline event not found' });
    }
    res.status(204).send();
  } catch (err) {
    console.error('Failed to delete timeline event:', err);
    res.status(500).json({ error: 'Failed to delete timeline event' });
  }
});

export default router;
