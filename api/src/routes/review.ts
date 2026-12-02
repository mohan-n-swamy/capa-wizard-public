import { Router } from 'express';
import {
  getReviews,
  createReview,
  updateReview,
  buildCAPASummary,
} from '../services/review-service';

const router = Router();
router.use((req, res, next) => { if (res.locals.resolvedCapaId) req.params.id = res.locals.resolvedCapaId; next(); });

/** GET /:id/review — get all reviews + CAPA summary */
router.get('/:id/review', async (req, res) => {
  try {
    const [reviews, summary] = await Promise.all([
      getReviews(req.params.id),
      buildCAPASummary(req.params.id),
    ]);
    res.json({ reviews, summary });
  } catch (err) {
    console.error('Failed to fetch reviews:', err);
    res.status(500).json({ error: 'Failed to fetch review data' });
  }
});

/** POST /:id/review — submit a bar raiser review */
router.post('/:id/review', async (req, res) => {
  const { decision, comments, reviewer_id } = req.body;
  if (!decision) {
    return res.status(400).json({ error: 'decision is required' });
  }
  if (!['APPROVED', 'REJECTED', 'REWORK_REQUESTED'].includes(decision)) {
    return res.status(400).json({ error: 'decision must be APPROVED, REJECTED, or REWORK_REQUESTED' });
  }
  try {
    const review = await createReview(req.params.id, { decision, comments, reviewer_id });
    res.status(201).json(review);
  } catch (err) {
    console.error('Failed to create review:', err);
    res.status(500).json({ error: 'Failed to submit review' });
  }
});

/** PATCH /:id/review/:reviewId — update a review decision */
router.patch('/:id/review/:reviewId', async (req, res) => {
  const { decision, comments } = req.body;
  try {
    const review = await updateReview(req.params.reviewId, { decision, comments });
    res.json(review);
  } catch (err) {
    console.error('Failed to update review:', err);
    const message = err instanceof Error ? err.message : 'Failed to update';
    const code = message === 'Review not found' ? 404 : message === 'No fields to update' ? 400 : 500;
    res.status(code).json({ error: message });
  }
});

export default router;
