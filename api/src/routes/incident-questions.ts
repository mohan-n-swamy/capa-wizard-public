import { Router } from 'express';
import { query } from '../db/pool';

const router = Router();
router.use((req, res, next) => { if (res.locals.resolvedCapaId) req.params.id = res.locals.resolvedCapaId; next(); });

// Seed questions per cluster — last in each cluster is an action generator
export const SEED_QUESTIONS: Array<{
  cluster: string;
  question: string;
  is_action_generator: boolean;
}> = [
  // Detection (3)
  { cluster: 'detection', question: 'How was this incident first detected? (monitoring alert, customer complaint, internal audit, etc.)', is_action_generator: false },
  { cluster: 'detection', question: 'How long after the incident started was it detected? What delayed detection?', is_action_generator: false },
  { cluster: 'detection', question: 'What monitoring or alerting improvements could detect this class of issue earlier?', is_action_generator: true },

  // Diagnosis (3)
  { cluster: 'diagnosis', question: 'What was the initial hypothesis for the root cause? Was it correct?', is_action_generator: false },
  { cluster: 'diagnosis', question: 'What data, logs, or tools were used to diagnose the issue?', is_action_generator: false },
  { cluster: 'diagnosis', question: 'What diagnostic tooling or runbook gaps slowed down the investigation?', is_action_generator: true },

  // Containment (4)
  { cluster: 'containment', question: 'What immediate containment actions were taken?', is_action_generator: false },
  { cluster: 'containment', question: 'How long did it take from detection to containment?', is_action_generator: false },
  { cluster: 'containment', question: 'Were there any unintended side effects of the containment actions?', is_action_generator: false },
  { cluster: 'containment', question: 'What containment playbook or SOP changes would reduce future response time?', is_action_generator: true },

  // Customer Rescue (5)
  { cluster: 'customer_rescue', question: 'Were affected customers identified and notified? How?', is_action_generator: false },
  { cluster: 'customer_rescue', question: 'What remediation was offered to affected customers (refund, retest, apology)?', is_action_generator: false },
  { cluster: 'customer_rescue', question: 'How many customers required follow-up after the initial rescue?', is_action_generator: false },
  { cluster: 'customer_rescue', question: 'Was there any regulatory or compliance notification required?', is_action_generator: false },
  { cluster: 'customer_rescue', question: 'What customer communication template or process improvements are needed?', is_action_generator: true },
];

// GET /api/capas/:id/incident-questions
router.get('/:id/incident-questions', async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT id, capa_id, cluster, question, answer, is_action_generator, sort_order, created_at
       FROM incident_questions
       WHERE capa_id = $1
       ORDER BY sort_order ASC`,
      [req.params.id],
    );
    res.json(rows);
  } catch (err) {
    console.error('Failed to fetch incident questions:', err);
    res.status(500).json({ error: 'Failed to fetch incident questions' });
  }
});

// POST /api/capas/:id/incident-questions/seed — generates seed questions for a CAPA
router.post('/:id/incident-questions/seed', async (req, res) => {
  try {
    // Check if questions already exist
    const { rows: existing } = await query(
      `SELECT COUNT(*)::int AS count FROM incident_questions WHERE capa_id = $1`,
      [req.params.id],
    );

    if (existing[0].count > 0) {
      return res.status(409).json({ error: 'Questions already seeded for this CAPA' });
    }

    // Insert all seed questions
    const values: unknown[] = [];
    const placeholders: string[] = [];
    let idx = 1;

    SEED_QUESTIONS.forEach((q, sortOrder) => {
      placeholders.push(`($${idx}, $${idx + 1}, $${idx + 2}, $${idx + 3}, $${idx + 4})`);
      values.push(req.params.id, q.cluster, q.question, q.is_action_generator, sortOrder);
      idx += 5;
    });

    const { rows } = await query(
      `INSERT INTO incident_questions (capa_id, cluster, question, is_action_generator, sort_order)
       VALUES ${placeholders.join(', ')}
       RETURNING *`,
      values,
    );

    res.status(201).json(rows);
  } catch (err) {
    console.error('Failed to seed incident questions:', err);
    res.status(500).json({ error: 'Failed to seed incident questions' });
  }
});

// PATCH /api/capas/:id/incident-questions/:questionId — answer a question
router.patch('/:id/incident-questions/:questionId', async (req, res) => {
  const { answer } = req.body;

  if (answer === undefined) {
    return res.status(400).json({ error: 'Answer is required' });
  }

  try {
    const { rows, rowCount } = await query(
      `UPDATE incident_questions
       SET answer = $1
       WHERE id = $2 AND capa_id = $3
       RETURNING *`,
      [answer, req.params.questionId, req.params.id],
    );

    if (rowCount === 0) {
      return res.status(404).json({ error: 'Question not found' });
    }

    res.json(rows[0]);
  } catch (err) {
    console.error('Failed to answer incident question:', err);
    res.status(500).json({ error: 'Failed to answer question' });
  }
});

// DELETE /api/capas/:id/incident-questions/:questionId
router.delete('/:id/incident-questions/:questionId', async (req, res) => {
  try {
    const { rowCount } = await query(
      `DELETE FROM incident_questions WHERE id = $1 AND capa_id = $2`,
      [req.params.questionId, req.params.id],
    );

    if (rowCount === 0) {
      return res.status(404).json({ error: 'Question not found' });
    }
    res.status(204).send();
  } catch (err) {
    console.error('Failed to delete incident question:', err);
    res.status(500).json({ error: 'Failed to delete incident question' });
  }
});

export default router;
