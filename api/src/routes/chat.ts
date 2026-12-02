import { Router } from 'express';
import { query } from '../db/pool';
import { chatStream, extractStructuredData } from '../ai/orchestrator';
import { applyExtractedData } from '../services/extraction-service';
import type { CAPAPhase, PhaseContext } from '../ai/types';
import { validatePhase, transitionPhase, nextPhase } from '../services/phase-engine';

const router = Router();
router.use((req, res, next) => { if (res.locals.resolvedCapaId) req.params.id = res.locals.resolvedCapaId; next(); });

// GET /api/capas/:id/chat — fetch conversation history
router.get('/:id/chat', async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT id, capa_id, role, phase, content, metadata, created_at
       FROM conversation_messages
       WHERE capa_id = $1
       ORDER BY created_at ASC`,
      [req.params.id],
    );
    res.json(rows);
  } catch (err) {
    console.error('Failed to fetch chat history:', err);
    res.status(500).json({ error: 'Failed to fetch chat history' });
  }
});

// POST /api/capas/:id/chat — send message, stream AI response via SSE
router.post('/:id/chat', async (req, res) => {
  const { message } = req.body;
  const capaId = req.params.id;

  if (!message?.trim()) {
    return res.status(400).json({ error: 'Message is required' });
  }

  try {
    // 1. Fetch CAPA for phase context
    const { rows: capaRows } = await query(
      `SELECT id, capa_number, current_phase FROM capas WHERE id = $1`,
      [capaId],
    );

    if (capaRows.length === 0) {
      return res.status(404).json({ error: 'CAPA not found' });
    }

    const capa = capaRows[0];

    // 2.5 Validate current phase to inject progress into AI context
    const phaseProgress = await validatePhase(capaId, capa.current_phase as CAPAPhase);

    // 2. Persist user message
    await query(
      `INSERT INTO conversation_messages (capa_id, role, phase, content)
       VALUES ($1, 'USER', $2, $3)`,
      [capaId, capa.current_phase, message],
    );

    // 3. Build PhaseContext from recent messages
    const { rows: recentMessages } = await query(
      `SELECT role, content FROM conversation_messages
       WHERE capa_id = $1
       ORDER BY created_at DESC LIMIT 10`,
      [capaId],
    );

    const context: PhaseContext = {
      capaId,
      capaNumber: capa.capa_number,
      phase: capa.current_phase as CAPAPhase,
      previousMessages: recentMessages.reverse().map((m: { role: string; content: string }) => ({
        role: m.role === 'AI' ? ('assistant' as const) : ('user' as const),
        content: m.content,
      })),
      structuredData: await (async () => {
        const { rows: capaData } = await query(
          `SELECT title, incident_date, department, line_head_id,
                  customers_affected, duration_start, duration_end,
                  detection_time, monetary_impact FROM capas WHERE id = $1`,
          [capaId],
        );
        const sd: Record<string, unknown> = {};
        if (capaData.length > 0) {
          for (const [key, value] of Object.entries(capaData[0])) {
            if (value !== null) sd[key] = value;
          }
        }
        return sd;
      })(),
      phaseProgress,
    };

    // 4. Set SSE headers and stream
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    let fullResponse = '';

    for await (const chunk of chatStream(message, context)) {
      fullResponse += chunk;
      res.write(`data: ${chunk}\n\n`);
    }

    // 4.5 Extract structured data from conversation and write to DB
    const EXTRACTABLE_PHASES = ['INITIATION', 'FACTS_IMPACT', 'FACTS_INCIDENT'];
    if (EXTRACTABLE_PHASES.includes(capa.current_phase)) {
      try {
        const extracted = await extractStructuredData(
          capa.current_phase,
          context.previousMessages.concat([
            { role: 'user' as const, content: message },
            { role: 'assistant' as const, content: fullResponse },
          ]),
        );
        if (extracted) {
          const result = await applyExtractedData(capaId, capa.current_phase as any, extracted);
          if (result.fieldsWritten.length > 0) {
            console.log(`Extracted fields for CAPA ${capaId}:`, result.fieldsWritten);
          }
          if (result.errors.length > 0) {
            console.warn(`Extraction errors for CAPA ${capaId}:`, result.errors);
          }
        }
      } catch (extractErr) {
        console.error('Structured data extraction failed (non-fatal):', extractErr);
      }
    }

    // 5. Validate ONCE — result used for both metadata and phase transition
    //    Wrapped in try/catch so a transient validation failure doesn't lose the AI response.
    let postValidation: { complete: boolean; progress: number; missing: string[] } | null = null;
    try {
      postValidation = await validatePhase(capaId, capa.current_phase as CAPAPhase);
    } catch (valErr) {
      console.error('Phase validation failed (persisting without metadata):', valErr);
    }

    // 6. Persist AI response with phase validation metadata (null if validation failed)
    await query(
      `INSERT INTO conversation_messages (capa_id, role, phase, content, metadata)
       VALUES ($1, 'AI', $2, $3, $4)`,
      [capaId, capa.current_phase, fullResponse, postValidation ? JSON.stringify({
        phase_progress: postValidation.progress,
        phase_complete: postValidation.complete,
        missing_fields: postValidation.missing,
      }) : null],
    );

    // 7. Check for auto-transition using the same validation result
    try {
      if (postValidation) {
        res.write(`data: ${JSON.stringify({ type: 'phase_validation', ...postValidation })}\n\n`);
      }

      if (postValidation?.complete) {
        const next = nextPhase(capa.current_phase as CAPAPhase);
        if (next) {
          await transitionPhase(capaId, next);
          res.write(`data: ${JSON.stringify({ type: 'phase_transition', from: capa.current_phase, to: next })}\n\n`);
        }
      }
    } catch (phaseErr) {
      console.error('Phase validation error (non-fatal):', phaseErr);
    }

    // 8. ONLY NOW close the SSE stream — after all events are sent
    res.write('data: [DONE]\n\n');
    res.end();
  } catch (err) {
    console.error('Failed to process chat:', err);
    // If headers already sent (mid-stream error), just end
    if (res.headersSent) {
      res.write(`data: [ERROR]\n\n`);
      res.end();
    } else {
      res.status(500).json({ error: 'Failed to process chat message' });
    }
  }
});

// GET /api/capas/:id/phase-progress — check current phase validation
router.get('/:id/phase-progress', async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT current_phase FROM capas WHERE id = $1`,
      [req.params.id],
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'CAPA not found' });
    }

    const phase = rows[0].current_phase as CAPAPhase;
    const validation = await validatePhase(req.params.id, phase);

    res.json({
      phase,
      ...validation,
    });
  } catch (err) {
    console.error('Failed to check phase progress:', err);
    res.status(500).json({ error: 'Failed to check phase progress' });
  }
});

// POST /api/capas/:id/phase/advance — explicitly advance to next phase
router.post('/:id/phase/advance', async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT current_phase FROM capas WHERE id = $1`,
      [req.params.id],
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'CAPA not found' });
    }

    const currentPhase = rows[0].current_phase as CAPAPhase;
    const validation = await validatePhase(req.params.id, currentPhase);

    if (!validation.complete) {
      return res.status(400).json({
        error: 'Current phase not complete',
        missing: validation.missing,
        progress: validation.progress,
      });
    }

    const next = nextPhase(currentPhase);
    if (!next) {
      return res.status(400).json({ error: 'Already at final phase' });
    }

    await transitionPhase(req.params.id, next);
    res.json({ from: currentPhase, to: next });
  } catch (err) {
    console.error('Failed to advance phase:', err);
    res.status(500).json({ error: 'Failed to advance phase' });
  }
});

export default router;
