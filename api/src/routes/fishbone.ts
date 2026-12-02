import { Router } from 'express';
import {
  initializeFishbone,
  getCategories,
  getCategory,
  addFailurePoint,
  removeFailurePoint,
  assignCategoryOwner,
  checkExistingAIPoints,
  bulkInsertAIPoints,
  gatherGenerationContext,
  regenerateAIPoints,
  validateFailurePoint,
  addUserFailurePoint,
  challengeFailurePoint,
  overrideChallenge,
  acceptCleanup,
} from '../services/fishbone-service';
import { pool } from '../db/pool';
import { generateStructuredJSON } from '../ai/orchestrator';
import { FISHBONE_SYSTEM_PROMPT, buildFishboneUserPrompt } from '../ai/generation-prompts';

const router = Router();
router.use((req, res, next) => { if (res.locals.resolvedCapaId) req.params.id = res.locals.resolvedCapaId; next(); });

// POST /api/capas/:id/fishbone/init
router.post('/:id/fishbone/init', async (req, res) => {
  try {
    const result = await initializeFishbone(req.params.id);

    if (result.alreadyExists) {
      return res.status(409).json({ error: 'Fishbone already initialized for this CAPA' });
    }

    res.status(201).json(result.categories);
  } catch (err) {
    console.error('Failed to initialize fishbone:', err);
    res.status(500).json({ error: 'Failed to initialize fishbone categories' });
  }
});

// POST /api/capas/:id/fishbone/generate
router.post('/:id/fishbone/generate', async (req, res) => {
  const capaId = req.params.id;

  // Advisory lock prevents concurrent generate calls for the same CAPA
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1 || '-fishbone-gen'))", [capaId]);

    // Auto-init: ensure the 6 category rows exist before generating failure points.
    // initializeFishbone is idempotent — safe to call even if already initialized.
    await initializeFishbone(capaId);

    // Idempotency: return existing data if AI points already generated
    const existingCount = await checkExistingAIPoints(capaId);
    if (existingCount > 0) {
      await client.query('COMMIT');
      const categories = await getCategories(capaId);
      return res.json(categories);
    }

    // Gather context, build prompt, call AI
    const contextString = await gatherGenerationContext(capaId);
    const userPrompt = buildFishboneUserPrompt({
      incident_description: contextString,
      impact_data: '',
      detection_qa: '',
      diagnosis_qa: '',
      containment_qa: '',
      customer_rescue_qa: '',
    });
    const aiResponse = await generateStructuredJSON(FISHBONE_SYSTEM_PROMPT, userPrompt);

    // Bulk-insert AI-suggested failure points and return refreshed categories
    const categories = await bulkInsertAIPoints(capaId, aiResponse);
    await client.query('COMMIT');
    res.json(categories);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Failed to generate fishbone failure points:', err);
    res.status(500).json({ error: 'Failed to generate fishbone failure points' });
  } finally {
    client.release();
  }
});

// POST /api/capas/:id/fishbone/regenerate
router.post('/:id/fishbone/regenerate', async (req, res) => {
  try {
    const categories = await regenerateAIPoints(req.params.id);
    res.json(categories);
  } catch (err) {
    console.error('Failed to regenerate fishbone failure points:', err);
    res.status(500).json({ error: 'Failed to regenerate fishbone failure points' });
  }
});

// GET /api/capas/:id/fishbone
router.get('/:id/fishbone', async (req, res) => {
  try {
    const categories = await getCategories(req.params.id);
    res.json(categories);
  } catch (err) {
    console.error('Failed to fetch fishbone categories:', err);
    res.status(500).json({ error: 'Failed to fetch fishbone categories' });
  }
});

// GET /api/capas/:id/fishbone/:categoryId
router.get('/:id/fishbone/:categoryId', async (req, res) => {
  try {
    const category = await getCategory(req.params.categoryId);

    if (!category) {
      return res.status(404).json({ error: 'Category not found' });
    }

    res.json(category);
  } catch (err) {
    console.error('Failed to fetch fishbone category:', err);
    res.status(500).json({ error: 'Failed to fetch fishbone category' });
  }
});

// POST /api/capas/:id/fishbone/:categoryId/failure-points
router.post('/:id/fishbone/:categoryId/failure-points', async (req, res) => {
  const { description, source } = req.body;

  if (!description?.trim()) {
    return res.status(400).json({ error: 'Description is required' });
  }

  try {
    const fp = await addFailurePoint(
      req.params.categoryId,
      description.trim(),
      source === 'AI_SUGGESTED' ? 'AI_SUGGESTED' : 'USER_ADDED',
    );
    res.status(201).json(fp);
  } catch (err) {
    console.error('Failed to add failure point:', err);
    res.status(500).json({ error: 'Failed to add failure point' });
  }
});

// DELETE /api/capas/:id/fishbone/failure-points/:fpId
router.delete('/:id/fishbone/failure-points/:fpId', async (req, res) => {
  try {
    const deleted = await removeFailurePoint(req.params.fpId);

    if (deleted === 0) {
      return res.status(404).json({ error: 'Failure point not found' });
    }

    res.status(204).send();
  } catch (err) {
    console.error('Failed to remove failure point:', err);
    res.status(500).json({ error: 'Failed to remove failure point' });
  }
});

// PATCH /api/capas/:id/fishbone/failure-points/:fpId/validate
router.patch('/:id/fishbone/failure-points/:fpId/validate', async (req, res) => {
  const { validation_status, user_response } = req.body;

  if (validation_status !== 'CONFIRMED' && validation_status !== 'RULED_OUT') {
    return res.status(400).json({ error: "validation_status must be 'CONFIRMED' or 'RULED_OUT'" });
  }

  try {
    const updated = await validateFailurePoint(
      req.params.fpId,
      validation_status,
      user_response,
    );

    if (!updated) {
      return res.status(404).json({ error: 'Failure point not found' });
    }

    res.json(updated);
  } catch (err) {
    console.error('Failed to validate failure point:', err);
    res.status(500).json({ error: 'Failed to validate failure point' });
  }
});

// PATCH /api/capas/:id/fishbone/:categoryId/owner
router.patch('/:id/fishbone/:categoryId/owner', async (req, res) => {
  const { owner_id } = req.body;

  if (!owner_id) {
    return res.status(400).json({ error: 'owner_id is required' });
  }

  try {
    const updated = await assignCategoryOwner(req.params.categoryId, owner_id);

    if (!updated) {
      return res.status(404).json({ error: 'Category not found' });
    }

    res.json(updated);
  } catch (err) {
    console.error('Failed to assign category owner:', err);
    res.status(500).json({ error: 'Failed to assign category owner' });
  }
});

// --- Interactive Validation Routes ---

// Add user failure point
router.post('/:id/fishbone/failure-points', async (req, res) => {
  try {
    const { category_id, description } = req.body;
    if (!category_id || !description) {
      return res.status(400).json({ error: 'category_id and description required' });
    }
    const fp = await addUserFailurePoint(category_id, description);
    const context = await gatherGenerationContext(req.params.id);
    const challenge = await challengeFailurePoint(fp.id, 'confirm', undefined, context);
    res.json({ failure_point: fp, ...challenge });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Challenge (initiate or continue)
router.post('/:id/fishbone/failure-points/:fpId/challenge', async (req, res) => {
  try {
    const { action, user_response } = req.body;
    const context = await gatherGenerationContext(req.params.id);
    const result = await challengeFailurePoint(req.params.fpId, action, user_response, context);

    // If confirmed and satisfied, auto-create 5-Why chain
    if (result.is_satisfied && action === 'confirm') {
      try {
        const { createChainForFailurePoint } = await import('../services/five-why-service');
        await createChainForFailurePoint(req.params.id, req.params.fpId, context);
      } catch (chainErr) {
        console.error('Failed to auto-create 5-Why chain:', chainErr);
      }
    }

    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Override
router.post('/:id/fishbone/failure-points/:fpId/override', async (req, res) => {
  try {
    const { reason, action } = req.body;
    if (!reason) return res.status(400).json({ error: 'reason required' });
    await overrideChallenge(req.params.fpId, reason, action || 'dismiss');
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Accept/revert grammar cleanup
router.patch('/:id/fishbone/failure-points/:fpId/accept-cleanup', async (req, res) => {
  try {
    const { accept, original_response } = req.body;
    const fp = await acceptCleanup(req.params.fpId, accept, original_response);
    res.json({ failure_point: fp });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
