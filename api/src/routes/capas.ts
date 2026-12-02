import { Router } from 'express';
import { query } from '../db/pool';
import { validatePhase } from '../services/phase-engine';
import type { CAPAPhase } from '../ai/types';
import type { AuthenticatedRequest } from '../middleware/auth';

export function canModifyArchive(
  user: { id: string; role: string },
  capa: { author_id: string },
): boolean {
  return capa.author_id === user.id || ['ADMIN', 'MANAGER'].includes(user.role);
}

const router = Router();
router.use((req, res, next) => { if (res.locals.resolvedCapaId) req.params.id = res.locals.resolvedCapaId; next(); });

// GET /api/capas — list CAPAs with optional filters
// Supports: ?status=DRAFT  ?phase=REVIEW  ?group=open|closed  ?department=  ?assignee=
router.get('/', async (req, res) => {
  try {
    const { status, department, assignee, phase, group } = req.query;
    const conditions: string[] = [];
    const params: unknown[] = [];
    let idx = 1;

    // Archived filter — default to non-archived only
    const showArchived = req.query.archived === 'true';
    conditions.push(`archived = ${showArchived}`);

    // Predefined groups matching dashboard stat definitions
    if (group === 'open') {
      conditions.push(`status NOT IN ('DRAFT', 'CLOSED_EFFECTIVE', 'CLOSED_FOLLOWUP')`);
    } else if (group === 'closed') {
      conditions.push(`status IN ('CLOSED_EFFECTIVE', 'CLOSED_FOLLOWUP')`);
    } else if (status) {
      conditions.push(`status = $${idx++}`);
      params.push(status);
    }
    if (phase) {
      conditions.push(`current_phase = $${idx++}`);
      params.push(phase);
    }
    if (department) {
      conditions.push(`department = $${idx++}`);
      params.push(department);
    }
    if (assignee) {
      conditions.push(`(author_id = $${idx} OR line_head_id = $${idx++})`);
      params.push(assignee);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const { rows } = await query(
      `SELECT id, capa_number, title, status, current_phase,
              incident_date, department, author_id, line_head_id,
              due_date, customers_affected, duration_start, duration_end,
              monetary_impact, sla_breaches, other_impact,
              created_at, updated_at
       FROM capas ${where}
       ORDER BY updated_at DESC`,
      params,
    );
    res.json(rows);
  } catch (err) {
    console.error('Failed to fetch CAPAs:', err);
    res.status(500).json({ error: 'Failed to fetch CAPAs' });
  }
});

// POST /api/capas — create a new CAPA with auto-generated number
router.post('/', async (req, res) => {
  const { department, incident_date } = req.body;

  try {
    const dept = department?.trim().toUpperCase() || '';
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');

    // Org-wide atomic sequence — unique across all departments
    const { rows: seqRows } = await query(`SELECT nextval('capa_org_seq') AS seq`);

    const seq = String(seqRows[0].seq).padStart(4, '0');
    const capaNumber = `${yyyy}-${mm}-${seq}`;

    const authorId = (req as AuthenticatedRequest).user.id;

    const { rows } = await query(
      `INSERT INTO capas (capa_number, department, incident_date, status, current_phase, author_id)
       VALUES ($1, $2, $3, 'DRAFT', 'INITIATION', $4)
       RETURNING *`,
      [capaNumber, dept, incident_date || null, authorId],
    );

    res.status(201).json(rows[0]);
  } catch (err) {
    console.error('Failed to create CAPA:', err);
    res.status(500).json({ error: 'Failed to create CAPA' });
  }
});

// GET /api/capas/drafts — list current user's unsubmitted drafts
router.get('/drafts', async (req, res) => {
  try {
    const userId = (req as AuthenticatedRequest).user.id;

    const { rows } = await query(
      `SELECT id, capa_number, title, status, current_phase,
              department, incident_date, updated_at, created_at
       FROM capas
       WHERE author_id = $1 AND status = 'DRAFT' AND archived = false
       ORDER BY updated_at DESC`,
      [userId],
    );
    res.json(rows);
  } catch (err) {
    console.error('Failed to fetch drafts:', err);
    res.status(500).json({ error: 'Failed to fetch drafts' });
  }
});

// GET /api/capas/mine — list all CAPAs authored by current user (all statuses)
router.get('/mine', async (req, res) => {
  try {
    const userId = (req as AuthenticatedRequest).user.id;

    const { rows } = await query(
      `SELECT id, capa_number, title, status, current_phase,
              department, incident_date, due_date, updated_at, created_at
       FROM capas
       WHERE author_id = $1 AND archived = false
       ORDER BY updated_at DESC`,
      [userId],
    );
    res.json(rows);
  } catch (err) {
    console.error('Failed to fetch my CAPAs:', err);
    res.status(500).json({ error: 'Failed to fetch my CAPAs' });
  }
});

// GET /api/capas/:id — get single CAPA with phase validation
router.get('/:id', async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT * FROM capas WHERE id::text = $1 OR capa_number = $1`,
      [req.params.id],
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'CAPA not found' });
    }

    const capa = rows[0];
    const phaseValidation = await validatePhase(capa.id, capa.current_phase as CAPAPhase);

    res.json({ ...capa, phase_validation: phaseValidation });
  } catch (err) {
    console.error('Failed to fetch CAPA:', err);
    res.status(500).json({ error: 'Failed to fetch CAPA' });
  }
});

// PATCH /api/capas/:id — partial update (supports auto-save)
router.patch('/:id', async (req, res) => {
  const allowedFields = [
    'title', 'department', 'incident_date', 'due_date',
    'customers_affected', 'duration_start', 'duration_end',
    'detection_time', 'monetary_impact', 'sla_breaches',
    'other_impact', 'summary', 'author_id', 'line_head_id',
    'status', 'current_phase', 'review_mode',
  ];

  const updates: string[] = [];
  const params: unknown[] = [];
  let idx = 1;

  for (const field of allowedFields) {
    if (req.body[field] !== undefined) {
      updates.push(`${field} = $${idx++}`);
      params.push(req.body[field]);
    }
  }

  if (updates.length === 0) {
    return res.status(400).json({ error: 'No valid fields to update' });
  }

  updates.push(`updated_at = NOW()`);
  params.push(req.params.id);

  try {
    const { rows } = await query(
      `UPDATE capas SET ${updates.join(', ')} WHERE id = $${idx} RETURNING *`,
      params,
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'CAPA not found' });
    }

    res.json(rows[0]);
  } catch (err) {
    console.error('Failed to update CAPA:', err);
    res.status(500).json({ error: 'Failed to update CAPA' });
  }
});

// POST /api/capas/:id/submit — submit a draft CAPA for investigation
router.post('/:id/submit', async (req, res) => {
  try {
    const { rows } = await query(
      `UPDATE capas
       SET status = 'IN_REVIEW',
           current_phase = 'REVIEW',
           updated_at = NOW()
       WHERE id = $1 AND status = 'DRAFT'
       RETURNING *`,
      [req.params.id],
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Draft not found or already submitted' });
    }

    res.json(rows[0]);
  } catch (err) {
    console.error('Failed to submit CAPA:', err);
    res.status(500).json({ error: 'Failed to submit CAPA' });
  }
});

// DELETE /api/capas/:id — soft-delete by setting status to CLOSED_EFFECTIVE
router.delete('/:id', async (req, res) => {
  try {
    const { rows } = await query(
      `UPDATE capas SET status = 'CLOSED_EFFECTIVE', updated_at = NOW()
       WHERE id = $1 RETURNING id, capa_number, status`,
      [req.params.id],
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'CAPA not found' });
    }

    res.json(rows[0]);
  } catch (err) {
    console.error('Failed to delete CAPA:', err);
    res.status(500).json({ error: 'Failed to delete CAPA' });
  }
});

// POST /api/capas/:id/archive
router.post('/:id/archive', async (req, res) => {
  try {
    const user = (req as any).user as { id: string; role: string };

    const { rows: found } = await query(
      'SELECT id, author_id, archived FROM capas WHERE id = $1',
      [req.params.id],
    );
    if (found.length === 0) return res.status(404).json({ error: 'CAPA not found' });

    const capa = found[0];

    if (!canModifyArchive(user, capa)) {
      return res.status(403).json({ error: 'Not authorized to archive this CAPA' });
    }

    if (capa.archived) {
      return res.status(409).json({ error: 'CAPA is already archived' });
    }

    // Atomic update — WHERE archived = false guards against race condition
    const { rows } = await query(
      `UPDATE capas
       SET archived = true, archived_at = NOW(), archived_by = $2, updated_at = NOW()
       WHERE id = $1 AND archived = false
       RETURNING id, capa_number, title, archived, archived_at`,
      [req.params.id, user.id],
    );

    if (rows.length === 0) {
      // Race condition: another request archived it between our SELECT and UPDATE
      return res.status(409).json({ error: 'CAPA is already archived' });
    }

    res.json(rows[0]);
  } catch (err) {
    console.error('Failed to archive CAPA:', err);
    res.status(500).json({ error: 'Failed to archive CAPA' });
  }
});

// POST /api/capas/:id/unarchive
router.post('/:id/unarchive', async (req, res) => {
  try {
    const user = (req as any).user as { id: string; role: string };

    const { rows: found } = await query(
      'SELECT id, author_id, archived FROM capas WHERE id = $1',
      [req.params.id],
    );
    if (found.length === 0) return res.status(404).json({ error: 'CAPA not found' });

    const capa = found[0];

    if (!canModifyArchive(user, capa)) {
      return res.status(403).json({ error: 'Not authorized to unarchive this CAPA' });
    }

    if (!capa.archived) {
      return res.status(409).json({ error: 'CAPA is not archived' });
    }

    // Atomic update — WHERE archived = true guards against race condition
    const { rows } = await query(
      `UPDATE capas
       SET archived = false, archived_at = NULL, archived_by = NULL, updated_at = NOW()
       WHERE id = $1 AND archived = true
       RETURNING id, capa_number, title, archived`,
      [req.params.id],
    );

    if (rows.length === 0) {
      // Race condition: another request unarchived it between our SELECT and UPDATE
      return res.status(409).json({ error: 'CAPA is not archived' });
    }

    res.json(rows[0]);
  } catch (err) {
    console.error('Failed to unarchive CAPA:', err);
    res.status(500).json({ error: 'Failed to unarchive CAPA' });
  }
});

export default router;
