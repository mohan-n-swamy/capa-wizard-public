import { Router } from 'express';
import { query } from '../db/pool';

const router = Router();

// GET /api/users — list all users (name + email + id) for dropdowns
router.get('/', async (_req, res) => {
  try {
    const { rows } = await query(
      `SELECT id, name, email FROM users ORDER BY name ASC`,
    );
    res.json(rows);
  } catch (err) {
    console.error('Failed to fetch users:', err);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

export default router;
