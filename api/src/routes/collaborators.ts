import { Router } from 'express';
import { query } from '../db/pool';
import type { AuthenticatedRequest } from '../middleware/auth';
import { requireCapaAccess, type CapaAccessRequest } from '../middleware/capa-access';
import { searchPeople, ensureUserExists } from '../services/people-service';

const router = Router();
router.use((req, res, next) => { if (res.locals.resolvedCapaId) req.params.id = res.locals.resolvedCapaId; next(); });

// ─── Collaborator CRUD ────────────────────────────────────────────────

/** GET /:id/collaborators — list all collaborators on a CAPA */
router.get('/:id/collaborators', requireCapaAccess('view'), async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT cc.id, cc.role, cc.assigned_phases, cc.created_at,
              u.id AS user_id, u.name, u.email, u.avatar_url
       FROM capa_collaborators cc
       JOIN users u ON cc.user_id = u.id
       WHERE cc.capa_id = $1
       ORDER BY
         CASE cc.role
           WHEN 'OWNER' THEN 0
           WHEN 'REVIEWER' THEN 1
           WHEN 'CONTRIBUTOR' THEN 2
           WHEN 'COMMENTER' THEN 3
           WHEN 'VIEWER' THEN 4
         END,
         u.name`,
      [req.params.id],
    );
    res.json(rows);
  } catch (err) {
    console.error('Failed to list collaborators:', err);
    res.status(500).json({ error: 'Failed to list collaborators' });
  }
});

/** POST /:id/collaborators — add a collaborator (OWNER only) */
router.post('/:id/collaborators', requireCapaAccess('edit'), async (req, res) => {
  const access = (req as CapaAccessRequest).capaAccess;
  if (!access.isAuthor) {
    return res.status(403).json({ error: 'Only the CAPA owner can add collaborators' });
  }

  const { email, name, avatarUrl, role, assignedPhases } = req.body;
  if (!email) return res.status(400).json({ error: 'email is required' });

  const validRoles = ['VIEWER', 'COMMENTER', 'CONTRIBUTOR', 'REVIEWER'];
  if (role && !validRoles.includes(role)) {
    return res.status(400).json({ error: `role must be one of: ${validRoles.join(', ')}` });
  }

  try {
    const userId = await ensureUserExists({
      email,
      name: name || email.split('@')[0],
      avatarUrl: avatarUrl || null,
      source: 'local',
    });

    const inviterId = (req as AuthenticatedRequest).user.id;
    const { rows } = await query(
      `INSERT INTO capa_collaborators (capa_id, user_id, role, assigned_phases, invited_by)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (capa_id, user_id) DO UPDATE SET
         role = EXCLUDED.role,
         assigned_phases = EXCLUDED.assigned_phases
       RETURNING *`,
      [req.params.id, userId, role || 'VIEWER', assignedPhases || [], inviterId],
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error('Failed to add collaborator:', err);
    res.status(500).json({ error: 'Failed to add collaborator' });
  }
});

/** PATCH /:id/collaborators/:collabId — update role or assigned phases */
router.patch('/:id/collaborators/:collabId', requireCapaAccess('edit'), async (req, res) => {
  const access = (req as CapaAccessRequest).capaAccess;
  if (!access.isAuthor) {
    return res.status(403).json({ error: 'Only the CAPA owner can modify collaborators' });
  }

  const { role, assignedPhases } = req.body;
  if (!role && !assignedPhases) {
    return res.status(400).json({ error: 'Provide role or assignedPhases to update' });
  }

  const validRoles = ['VIEWER', 'COMMENTER', 'CONTRIBUTOR', 'REVIEWER'];
  if (role && !validRoles.includes(role)) {
    return res.status(400).json({ error: `role must be one of: ${validRoles.join(', ')}` });
  }

  try {
    const sets: string[] = [];
    const params: unknown[] = [req.params.collabId, req.params.id];
    let idx = 3;

    if (role) {
      sets.push(`role = $${idx++}`);
      params.push(role);
    }
    if (assignedPhases) {
      sets.push(`assigned_phases = $${idx++}`);
      params.push(assignedPhases);
    }

    const { rows } = await query(
      `UPDATE capa_collaborators
       SET ${sets.join(', ')}
       WHERE id = $1 AND capa_id = $2
       RETURNING *`,
      params,
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Collaborator not found' });
    }
    res.json(rows[0]);
  } catch (err) {
    console.error('Failed to update collaborator:', err);
    res.status(500).json({ error: 'Failed to update collaborator' });
  }
});

/** DELETE /:id/collaborators/:collabId — remove a collaborator (OWNER only) */
router.delete('/:id/collaborators/:collabId', requireCapaAccess('edit'), async (req, res) => {
  const access = (req as CapaAccessRequest).capaAccess;
  if (!access.isAuthor) {
    return res.status(403).json({ error: 'Only the CAPA owner can remove collaborators' });
  }

  try {
    const { rows: check } = await query(
      `SELECT role FROM capa_collaborators WHERE id = $1 AND capa_id = $2`,
      [req.params.collabId, req.params.id],
    );
    if (check.length === 0) return res.status(404).json({ error: 'Collaborator not found' });
    if (check[0].role === 'OWNER') return res.status(400).json({ error: 'Cannot remove the CAPA owner' });

    await query(
      `DELETE FROM capa_collaborators WHERE id = $1 AND capa_id = $2`,
      [req.params.collabId, req.params.id],
    );
    res.status(204).end();
  } catch (err) {
    console.error('Failed to remove collaborator:', err);
    res.status(500).json({ error: 'Failed to remove collaborator' });
  }
});

// ─── People Search ────────────────────────────────────────────────────

/** GET /:id/people/search?q=query — search Google directory + local users */
router.get('/:id/people/search', requireCapaAccess('view'), async (req, res) => {
  const q = req.query.q as string;
  if (!q || q.trim().length < 2) return res.json([]);

  try {
    const userId = (req as AuthenticatedRequest).user.id;
    const results = await searchPeople(q.trim(), userId);
    res.json(results);
  } catch (err) {
    console.error('People search failed:', err);
    res.status(500).json({ error: 'People search failed' });
  }
});

// ─── Comments ─────────────────────────────────────────────────────────

/** GET /:id/comments?phase=N — list comments for a phase (threaded) */
router.get('/:id/comments', requireCapaAccess('view'), async (req, res) => {
  const phase = parseInt(req.query.phase as string, 10);
  if (!phase || phase < 1 || phase > 10) {
    return res.status(400).json({ error: 'phase query param required (1-10)' });
  }

  try {
    const { rows } = await query(
      `SELECT cm.id, cm.phase, cm.content, cm.parent_id,
              cm.created_at, cm.updated_at,
              u.id AS user_id, u.name, u.email, u.avatar_url
       FROM capa_comments cm
       JOIN users u ON cm.user_id = u.id
       WHERE cm.capa_id = $1 AND cm.phase = $2
       ORDER BY cm.created_at ASC`,
      [req.params.id, phase],
    );
    res.json(rows);
  } catch (err) {
    console.error('Failed to list comments:', err);
    res.status(500).json({ error: 'Failed to list comments' });
  }
});

/** POST /:id/comments — create a comment (COMMENTER+) */
router.post('/:id/comments', requireCapaAccess('comment'), async (req, res) => {
  const { phase, content, parentId } = req.body;
  if (!phase || !content?.trim()) {
    return res.status(400).json({ error: 'phase and content are required' });
  }
  if (phase < 1 || phase > 10) {
    return res.status(400).json({ error: 'phase must be between 1 and 10' });
  }

  try {
    const userId = (req as AuthenticatedRequest).user.id;

    if (parentId) {
      const { rows: parent } = await query(
        `SELECT id FROM capa_comments WHERE id = $1 AND capa_id = $2`,
        [parentId, req.params.id],
      );
      if (parent.length === 0) {
        return res.status(400).json({ error: 'Parent comment not found' });
      }
    }

    const { rows } = await query(
      `INSERT INTO capa_comments (capa_id, phase, user_id, content, parent_id)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [req.params.id, phase, userId, content.trim(), parentId || null],
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error('Failed to create comment:', err);
    res.status(500).json({ error: 'Failed to create comment' });
  }
});

/** PATCH /:id/comments/:commentId — edit own comment */
router.patch('/:id/comments/:commentId', requireCapaAccess('comment'), async (req, res) => {
  const { content } = req.body;
  if (!content?.trim()) {
    return res.status(400).json({ error: 'content is required' });
  }

  const userId = (req as AuthenticatedRequest).user.id;
  try {
    const { rows } = await query(
      `UPDATE capa_comments
       SET content = $1, updated_at = NOW()
       WHERE id = $2 AND capa_id = $3 AND user_id = $4
       RETURNING *`,
      [content.trim(), req.params.commentId, req.params.id, userId],
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Comment not found or not yours to edit' });
    }
    res.json(rows[0]);
  } catch (err) {
    console.error('Failed to update comment:', err);
    res.status(500).json({ error: 'Failed to update comment' });
  }
});

/** DELETE /:id/comments/:commentId — delete own comment (or OWNER can delete any) */
router.delete('/:id/comments/:commentId', requireCapaAccess('comment'), async (req, res) => {
  const userId = (req as AuthenticatedRequest).user.id;
  const access = (req as CapaAccessRequest).capaAccess;

  try {
    let result;
    if (access.isAuthor) {
      result = await query(
        `DELETE FROM capa_comments WHERE id = $1 AND capa_id = $2 RETURNING id`,
        [req.params.commentId, req.params.id],
      );
    } else {
      result = await query(
        `DELETE FROM capa_comments WHERE id = $1 AND capa_id = $2 AND user_id = $3 RETURNING id`,
        [req.params.commentId, req.params.id, userId],
      );
    }

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Comment not found or not yours to delete' });
    }
    res.status(204).end();
  } catch (err) {
    console.error('Failed to delete comment:', err);
    res.status(500).json({ error: 'Failed to delete comment' });
  }
});

export default router;
