import { Router } from 'express';
import { query } from '../db/pool';
import { createReview } from '../services/review-service';
import { transitionPhase, nextPhase } from '../services/phase-engine';
import type { CAPAPhase } from '../ai/types';

const router = Router();

/**
 * GET /api/review-queue
 * Returns all CAPAs in the review pipeline, categorised by review state.
 * State is derived from submitted_at vs latest review created_at.
 */
router.get('/', async (req, res) => {
  try {
    const { rows } = await query(`
      WITH latest_review AS (
        SELECT DISTINCT ON (capa_id)
          capa_id, id AS review_id, decision, comments, created_at AS reviewed_at, reviewer_id
        FROM bar_raiser_reviews
        ORDER BY capa_id, created_at DESC
      )
      SELECT
        c.id, c.capa_number, c.title, c.department,
        c.current_phase, c.status,
        c.submitted_at, c.created_at,
        author.id   AS author_id,
        author.name AS author_name,
        author.email AS author_email,
        lr.review_id, lr.decision AS latest_decision,
        lr.comments  AS review_comments,
        lr.reviewed_at,
        reviewer.name AS reviewer_name,
        -- State derivation:
        -- INCOMING  = in REVIEW phase, and (no review yet OR submitted_at > reviewed_at)
        -- REWORK    = in REVIEW phase, latest = REWORK_REQUESTED, submitted_at <= reviewed_at
        -- APPROVED  = latest = APPROVED (any phase)
        CASE
          WHEN lr.decision = 'APPROVED' THEN 'APPROVED'
          WHEN c.current_phase = 'REVIEW' AND lr.decision IS NULL THEN 'INCOMING'
          WHEN c.current_phase = 'REVIEW' AND lr.decision = 'REWORK_REQUESTED'
               AND (c.submitted_at > lr.reviewed_at OR c.submitted_at IS NULL) THEN 'INCOMING'
          WHEN c.current_phase = 'REVIEW' AND lr.decision = 'REWORK_REQUESTED' THEN 'REWORK_REQUESTED'
          ELSE NULL
        END AS review_state
      FROM capas c
      JOIN users author ON author.id = c.author_id
      LEFT JOIN latest_review lr ON lr.capa_id = c.id
      LEFT JOIN users reviewer ON reviewer.id = lr.reviewer_id
      WHERE c.current_phase = 'REVIEW'
         OR lr.decision = 'APPROVED'
      ORDER BY c.submitted_at DESC NULLS LAST
    `);

    // Filter out nulls (shouldn't happen but defensive)
    const items = rows.filter((r: { review_state: string | null }) => r.review_state !== null);
    res.json(items);
  } catch (err) {
    console.error('Failed to fetch review queue:', err);
    res.status(500).json({ error: 'Failed to fetch review queue' });
  }
});

/**
 * POST /api/review-queue/capas/:id/review
 * Bar-raiser submits a review decision from the global queue.
 * On APPROVED: advances the CAPA phase automatically.
 */
router.post('/capas/:id/review', async (req, res) => {
  const { decision, comments, reviewer_id } = req.body;
  if (!decision || !['APPROVED', 'REWORK_REQUESTED', 'REJECTED'].includes(decision)) {
    return res.status(400).json({ error: 'decision must be APPROVED, REWORK_REQUESTED, or REJECTED' });
  }
  try {
    const review = await createReview(req.params.id, { decision, comments, reviewer_id });

    if (decision === 'APPROVED') {
      // Advance phase
      const { rows } = await query(`SELECT current_phase FROM capas WHERE id = $1`, [req.params.id]);
      if (rows[0]) {
        const next = nextPhase(rows[0].current_phase as CAPAPhase);
        if (next) await transitionPhase(req.params.id, next);
      }
    }

    res.status(201).json(review);
  } catch (err) {
    console.error('Failed to submit review:', err);
    res.status(500).json({ error: 'Failed to submit review' });
  }
});

/**
 * POST /api/review-queue/capas/:id/resubmit
 * Author marks rework complete and resubmits to the review queue.
 * Updates submitted_at so the INCOMING state derivation picks it up.
 */
router.post('/capas/:id/resubmit', async (req, res) => {
  try {
    const { rows } = await query(
      `UPDATE capas SET submitted_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND current_phase = 'REVIEW'
       RETURNING id, capa_number, submitted_at`,
      [req.params.id],
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'CAPA not found or not in review' });
    }
    res.json(rows[0]);
  } catch (err) {
    console.error('Failed to resubmit CAPA:', err);
    res.status(500).json({ error: 'Failed to resubmit' });
  }
});

export default router;
