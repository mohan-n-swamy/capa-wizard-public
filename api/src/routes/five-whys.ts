import { Router } from 'express';
import {
  getChains,
  getChain,
  answerWhy,
  addAIPushback,
  reviseAnswer,
  completeChain,
  assignOwner,
  validateEntry,
  branchEntry,
  interactiveAnswer,
  getHint,
  overrideEntry,
  acceptAction,
} from '../services/five-why-service';

const router = Router();
router.use((req, res, next) => { if (res.locals.resolvedCapaId) req.params.id = res.locals.resolvedCapaId; next(); });

// GET /api/capas/:id/five-whys — List all chains with entries
router.get('/:id/five-whys', async (req, res) => {
  try {
    const chains = await getChains(req.params.id);
    res.json(chains);
  } catch (err) {
    console.error('Failed to fetch 5-Why chains:', err);
    res.status(500).json({ error: 'Failed to fetch 5-Why chains' });
  }
});

// GET /api/capas/:id/five-whys/:chainId — Get single chain detail
router.get('/:id/five-whys/:chainId', async (req, res) => {
  try {
    const chain = await getChain(req.params.chainId);

    if (!chain) {
      return res.status(404).json({ error: 'Chain not found' });
    }

    res.json(chain);
  } catch (err) {
    console.error('Failed to fetch 5-Why chain:', err);
    res.status(500).json({ error: 'Failed to fetch chain' });
  }
});

// PATCH /api/capas/:id/five-whys/:chainId/entries/:entryId — Answer a why
router.patch('/:id/five-whys/:chainId/entries/:entryId', async (req, res) => {
  const { answer } = req.body;

  if (!answer?.trim()) {
    return res.status(400).json({ error: 'Answer is required' });
  }

  try {
    const entry = await answerWhy(req.params.chainId, req.params.entryId, answer.trim());
    res.json(entry);
  } catch (err) {
    console.error('Failed to answer why entry:', err);
    const message = err instanceof Error ? err.message : 'Failed to answer';
    res.status(err instanceof Error && err.message === 'Why entry not found' ? 404 : 500).json({ error: message });
  }
});

// PATCH /api/capas/:id/five-whys/:chainId/entries/:entryId/revise — Revise answer
router.patch('/:id/five-whys/:chainId/entries/:entryId/revise', async (req, res) => {
  const { revised_answer } = req.body;

  if (!revised_answer?.trim()) {
    return res.status(400).json({ error: 'Revised answer is required' });
  }

  try {
    const entry = await reviseAnswer(req.params.entryId, revised_answer.trim());
    res.json(entry);
  } catch (err) {
    console.error('Failed to revise answer:', err);
    const message = err instanceof Error ? err.message : 'Failed to revise';
    res.status(err instanceof Error && err.message === 'Why entry not found' ? 404 : 500).json({ error: message });
  }
});

// POST /api/capas/:id/five-whys/:chainId/entries/:entryId/pushback — Add AI pushback
router.post('/:id/five-whys/:chainId/entries/:entryId/pushback', async (req, res) => {
  const { pushback } = req.body;

  if (!pushback?.trim()) {
    return res.status(400).json({ error: 'Pushback text is required' });
  }

  try {
    const entry = await addAIPushback(req.params.entryId, pushback.trim());
    res.json(entry);
  } catch (err) {
    console.error('Failed to add pushback:', err);
    const message = err instanceof Error ? err.message : 'Failed to add pushback';
    res.status(err instanceof Error && err.message === 'Why entry not found' ? 404 : 500).json({ error: message });
  }
});

// POST /api/capas/:id/five-whys/:chainId/complete — Complete chain
router.post('/:id/five-whys/:chainId/complete', async (req, res) => {
  const { root_cause } = req.body;

  if (!root_cause?.trim()) {
    return res.status(400).json({ error: 'Root cause is required' });
  }

  try {
    const chain = await completeChain(req.params.chainId, root_cause.trim());
    res.json(chain);
  } catch (err) {
    console.error('Failed to complete chain:', err);
    const message = err instanceof Error ? err.message : 'Failed to complete chain';
    res.status(err instanceof Error && err.message === 'Chain not found' ? 404 : 500).json({ error: message });
  }
});

// PATCH /api/capas/:id/five-whys/:chainId/owner — Assign owner
router.patch('/:id/five-whys/:chainId/owner', async (req, res) => {
  const { owner_id } = req.body;

  if (!owner_id) {
    return res.status(400).json({ error: 'Owner ID is required' });
  }

  try {
    const chain = await assignOwner(req.params.chainId, owner_id);
    res.json(chain);
  } catch (err) {
    console.error('Failed to assign owner:', err);
    const message = err instanceof Error ? err.message : 'Failed to assign owner';
    res.status(err instanceof Error && err.message === 'Chain not found' ? 404 : 500).json({ error: message });
  }
});


// PATCH /api/capas/:id/five-whys/:chainId/entries/:entryId/validate
router.patch('/:id/five-whys/:chainId/entries/:entryId/validate', async (req, res) => {
  const { validation_status, answer } = req.body;

  if (!validation_status || !['CONFIRMED', 'EDITED'].includes(validation_status)) {
    return res.status(400).json({ error: 'validation_status must be CONFIRMED or EDITED' });
  }

  try {
    const entry = await validateEntry(req.params.entryId, validation_status, answer);

    if (!entry) {
      return res.status(404).json({ error: 'Entry not found' });
    }

    res.json(entry);
  } catch (err) {
    console.error('Failed to validate entry:', err);
    res.status(500).json({ error: 'Failed to validate entry' });
  }
});


// POST /api/capas/:id/five-whys/:chainId/entries/:entryId/branch — Create branch entry
router.post('/:id/five-whys/:chainId/entries/:entryId/branch', async (req, res) => {
  const { question, answer } = req.body;

  if (!question?.trim() || !answer?.trim()) {
    return res.status(400).json({ error: 'Question and answer are required' });
  }

  try {
    const entry = await branchEntry(req.params.chainId, req.params.entryId, question.trim(), answer.trim());
    res.status(201).json(entry);
  } catch (err) {
    console.error('Failed to create branch entry:', err);
    const message = err instanceof Error ? err.message : 'Failed to create branch';
    res.status(err instanceof Error && err.message === 'Parent entry not found' ? 404 : 500).json({ error: message });
  }
});

// ─── Interactive 5-Why endpoints ───

// POST /api/capas/:id/five-whys/:chainId/answer — Submit answer to current question
router.post('/:id/five-whys/:chainId/answer', async (req, res) => {
  const { entry_id, answer } = req.body;

  if (!entry_id || !answer?.trim()) {
    return res.status(400).json({ error: 'entry_id and answer are required' });
  }

  try {
    const result = await interactiveAnswer(req.params.chainId, entry_id, answer.trim(), req.params.id);
    res.json(result);
  } catch (err) {
    console.error('Failed to process interactive answer:', err);
    const message = err instanceof Error ? err.message : 'Failed to process answer';
    res.status(500).json({ error: message });
  }
});

// POST /api/capas/:id/five-whys/:chainId/hint — Request "Help me think" directions
router.post('/:id/five-whys/:chainId/hint', async (req, res) => {
  const { entry_id } = req.body;

  if (!entry_id) {
    return res.status(400).json({ error: 'entry_id is required' });
  }

  try {
    const result = await getHint(req.params.chainId, entry_id, req.params.id);
    res.json(result);
  } catch (err) {
    console.error('Failed to get hint:', err);
    const message = err instanceof Error ? err.message : 'Failed to get hint';
    res.status(500).json({ error: message });
  }
});

// POST /api/capas/:id/five-whys/:chainId/override — Override AI pushback on an entry
router.post('/:id/five-whys/:chainId/override', async (req, res) => {
  const { entry_id, reason } = req.body;

  if (!entry_id || !reason?.trim()) {
    return res.status(400).json({ error: 'entry_id and reason are required' });
  }

  try {
    const result = await overrideEntry(req.params.chainId, entry_id, reason.trim(), req.params.id);
    res.json(result);
  } catch (err) {
    console.error('Failed to override entry:', err);
    const message = err instanceof Error ? err.message : 'Failed to override';
    res.status(500).json({ error: message });
  }
});

// POST /api/capas/:id/five-whys/:chainId/accept-action — Accept/edit suggested action at root cause
router.post('/:id/five-whys/:chainId/accept-action', async (req, res) => {
  const { entry_id, action, status } = req.body;

  if (!entry_id || !action?.trim() || !['ACCEPTED', 'EDITED'].includes(status)) {
    return res.status(400).json({ error: 'entry_id, action, and status (ACCEPTED|EDITED) are required' });
  }

  try {
    const result = await acceptAction(entry_id, action.trim(), status);
    res.json(result);
  } catch (err) {
    console.error('Failed to accept action:', err);
    const message = err instanceof Error ? err.message : 'Failed to accept action';
    res.status(500).json({ error: message });
  }
});

export default router;
