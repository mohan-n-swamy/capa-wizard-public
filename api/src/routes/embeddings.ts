import { Router } from 'express';
import { findSimilar, queueEmbedding, backfillEmbeddings } from '../services/embedding-service';

const router = Router();
router.use((req, res, next) => { if (res.locals.resolvedCapaId) req.params.id = res.locals.resolvedCapaId; next(); });

// GET /api/capas/:id/similar — find CAPAs with similar embeddings
router.get('/:id/similar', async (req, res) => {
  try {
    const similar = await findSimilar(req.params.id);
    res.json(similar);
  } catch (err) {
    console.error('Failed to find similar CAPAs:', err);
    res.status(500).json({ error: 'Failed to find similar CAPAs' });
  }
});

// POST /api/capas/:id/embed — manually trigger embedding for a CAPA
router.post('/:id/embed', async (req, res) => {
  try {
    const jobId = await queueEmbedding(req.params.id, 'manual');
    res.json({ jobId });
  } catch (err) {
    console.error('Failed to queue embedding:', err);
    res.status(500).json({ error: 'Failed to queue embedding' });
  }
});

// POST /api/embeddings/backfill — re-embed all submitted CAPAs missing embeddings
router.post('/backfill', async (req, res) => {
  try {
    const count = await backfillEmbeddings();
    res.json({ queued: count });
  } catch (err) {
    console.error('Failed to backfill embeddings:', err);
    res.status(500).json({ error: 'Failed to backfill embeddings' });
  }
});

export default router;
