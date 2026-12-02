import { Router } from 'express';
import { query } from '../db/pool';
import type { AuthenticatedRequest } from '../middleware/auth';

const router = Router();

// GET /api/dashboard — personal dashboard aggregation
router.get('/', async (req, res) => {
  const userId = (req as AuthenticatedRequest).user.id;

  try {
    // Run all queries in parallel for speed
    const [authored, collaborating, pendingReview, recentActions, stats] = await Promise.all([
      // CAPAs authored by current user
      query(
        `SELECT id, capa_number, title, status, current_phase, department, updated_at
         FROM capas WHERE author_id = $1 AND status != 'DRAFT' AND archived = false
         ORDER BY updated_at DESC LIMIT 10`,
        [userId],
      ),
      // CAPAs where user is line head (collaborating)
      query(
        `SELECT id, capa_number, title, status, current_phase, department, updated_at
         FROM capas WHERE line_head_id = $1 AND author_id != $1 AND status != 'DRAFT' AND archived = false
         ORDER BY updated_at DESC LIMIT 10`,
        [userId],
      ),
      // CAPAs in REVIEW phase that user authored or is line head of
      query(
        `SELECT id, capa_number, title, status, current_phase, department, updated_at
         FROM capas
         WHERE current_phase = 'REVIEW'
           AND (author_id = $1 OR line_head_id = $1)
           AND status != 'DRAFT'
           AND archived = false
         ORDER BY updated_at DESC LIMIT 10`,
        [userId],
      ),
      // Recent action items assigned to user
      query(
        `SELECT a.id, a.action, a.status, a.type, a.due_date, a.capa_id,
                c.capa_number
         FROM action_items a
         JOIN capas c ON c.id = a.capa_id
         WHERE a.owner_id = $1 AND a.status != 'CLOSED' AND c.archived = false
         ORDER BY a.due_date ASC NULLS LAST LIMIT 10`,
        [userId],
      ),
      // Aggregate stats
      query(
        `SELECT
           COUNT(*) FILTER (WHERE (author_id = $1 OR line_head_id = $1) AND archived = false) AS total,
           COUNT(*) FILTER (WHERE author_id = $1 AND status = 'DRAFT' AND archived = false) AS drafts,
           COUNT(*) FILTER (WHERE (author_id = $1 OR line_head_id = $1) AND status NOT IN ('DRAFT', 'CLOSED_EFFECTIVE', 'CLOSED_FOLLOWUP') AND archived = false) AS open,
           COUNT(*) FILTER (WHERE (author_id = $1 OR line_head_id = $1) AND current_phase = 'REVIEW' AND archived = false) AS in_review,
           COUNT(*) FILTER (WHERE (author_id = $1 OR line_head_id = $1) AND status = 'CLOSED_EFFECTIVE' AND archived = false) AS closed
         FROM capas`,
        [userId],
      ),
    ]);

    res.json({
      authored: authored.rows,
      collaborating: collaborating.rows,
      pendingReview: pendingReview.rows,
      recentActions: recentActions.rows,
      stats: stats.rows[0],
    });
  } catch (err) {
    console.error('Failed to fetch dashboard:', err);
    res.status(500).json({ error: 'Failed to fetch dashboard' });
  }
});

export default router;
