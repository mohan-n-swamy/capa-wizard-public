import { Router } from 'express';
import { evaluatePhase } from '../services/evaluate-service';
import { query } from '../db/pool';
import { nextPhase, validatePhase } from '../services/phase-engine';
import { requireCapaAccess } from '../middleware/capa-access';
import { requireRole } from '../middleware/auth';
import type { CAPAPhase } from '../ai/types';

const router = Router();

// All routes require CAPA access (owner or collaborator)
router.use('/:id/evaluate', requireCapaAccess('edit'));
router.use('/:id/advance-phase', requireCapaAccess('edit'));
router.use('/:id/skip-evaluation', requireCapaAccess('edit'));

// POST /api/capas/:id/evaluate
// Body: { phase: string }
// Returns: { passed, cards[] }
router.post('/:id/evaluate', async (req, res) => {
  const { id } = req.params;
  const { phase } = req.body;

  if (!phase) {
    return res.status(400).json({ error: 'phase is required' });
  }

  try {
    const result = await evaluatePhase(id, phase);
    res.json(result);
  } catch (err) {
    console.error('Evaluate phase error:', err);
    res.status(500).json({ error: 'Evaluation failed' });
  }
});

// POST /api/capas/:id/skip-evaluation  (admin only)
// Marks current phase as AI-approved without running evaluation
router.post('/:id/skip-evaluation', requireRole('ADMIN'), async (req, res) => {
  const { id } = req.params;
  const { phase } = req.body;
  if (!phase) return res.status(400).json({ error: 'phase is required' });
  try {
    await query(
      `INSERT INTO capa_phase_states (capa_id, phase, ai_approved, approved_at)
       VALUES ($1, $2, true, NOW())
       ON CONFLICT (capa_id, phase) DO UPDATE SET ai_approved = true, approved_at = NOW()`,
      [id, phase],
    );
    res.json({ skipped: true });
  } catch (err) {
    console.error('Skip evaluation error:', err);
    res.status(500).json({ error: 'Failed to skip evaluation' });
  }
});

// POST /api/capas/:id/advance-phase
// Advances current_phase to next if allowed (Guided: requires ai_approved; Quick Fill: always)
router.post('/:id/advance-phase', async (req, res) => {
  const { id } = req.params;

  try {
    const { rows } = await query(`SELECT current_phase, review_mode FROM capas WHERE id = $1`, [id]);
    if (!rows[0]) return res.status(404).json({ error: 'CAPA not found' });

    const { current_phase, review_mode } = rows[0];
    const next = nextPhase(current_phase as CAPAPhase);

    if (!next) {
      return res.status(400).json({ error: 'Already at final phase' });
    }

    // Guided mode: check phase validation AND ai_approved
    if (review_mode === 'GUIDED') {
      const phaseVal = await validatePhase(id, current_phase as CAPAPhase);
      if (!phaseVal.complete) {
        return res.status(400).json({ error: `Phase not complete: ${phaseVal.missing.join(', ')}` });
      }

      // For phases that have evaluation criteria, check ai_approved
      const evaluatedPhases = ['INITIATION', 'FACTS_IMPACT', 'FACTS_INCIDENT', 'FISHBONE', 'FIVE_WHY', 'ACTIONS'];
      if (evaluatedPhases.includes(current_phase)) {
        const { rows: stateRows } = await query(
          `SELECT ai_approved FROM capa_phase_states WHERE capa_id = $1 AND phase = $2`,
          [id, current_phase],
        );
        if (!stateRows[0]?.ai_approved) {
          return res.status(400).json({ error: 'Phase requires AI evaluation before advancing (Guided mode)' });
        }
      }
    }

    // Advance phase
    const { rows: updated } = await query(
      `UPDATE capas SET current_phase = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
      [next, id],
    );

    res.json(updated[0]);
  } catch (err) {
    console.error('Advance phase error:', err);
    res.status(500).json({ error: 'Failed to advance phase' });
  }
});

export default router;
