import type { Request, Response, NextFunction } from 'express';
import { query } from '../db/pool';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Reserved sub-paths that should NOT be treated as CAPA IDs
const RESERVED_PATHS = new Set(['drafts', 'archived', 'mine']);

/**
 * Middleware that resolves capa_number (e.g. "2026-03-0007") in req.params.id
 * to the actual UUID. No-ops if already a UUID or reserved path.
 */
export async function resolveCapaId(req: Request, res: Response, next: NextFunction) {
  const id = req.params.id as string | undefined;
  if (!id || RESERVED_PATHS.has(id)) return next();
  if (UUID_RE.test(id)) {
    res.locals.resolvedCapaId = id;
    return next();
  }

  try {
    const { rows } = await query('SELECT id FROM capas WHERE capa_number = $1', [id]);
    if (rows.length === 0) return res.status(404).json({ error: 'CAPA not found' });
    req.params.id = rows[0].id;
    res.locals.resolvedCapaId = rows[0].id;
    next();
  } catch (err) {
    console.error('Failed to resolve CAPA ID:', err);
    res.status(500).json({ error: 'Failed to resolve CAPA ID' });
  }
}
