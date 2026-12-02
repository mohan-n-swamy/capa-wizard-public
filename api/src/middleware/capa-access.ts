import type { Request, Response, NextFunction } from 'express';
import { query } from '../db/pool';
import type { AuthenticatedRequest } from './auth';

type Permission = 'view' | 'comment' | 'edit' | 'review';
type CollabRole = 'VIEWER' | 'COMMENTER' | 'CONTRIBUTOR' | 'REVIEWER' | 'OWNER';

export interface CapaAccessRequest extends AuthenticatedRequest {
  capaAccess: {
    capaId: string;
    role: CollabRole;
    assignedPhases: number[];
    isAuthor: boolean;
  };
}

/**
 * Diamond permission model — NOT a linear hierarchy.
 * CONTRIBUTOR can edit but not review.
 * REVIEWER can review but not edit.
 * Only OWNER can do both.
 */
function hasPermission(role: CollabRole, permission: Permission): boolean {
  switch (permission) {
    case 'view':
      return true;
    case 'comment':
      return role !== 'VIEWER';
    case 'edit':
      return role === 'CONTRIBUTOR' || role === 'OWNER';
    case 'review':
      return role === 'REVIEWER' || role === 'OWNER';
  }
}

/**
 * Middleware factory — attach CAPA access info to request and enforce permission.
 *
 * Single query: fetches CAPA ownership + collaborator role via LEFT JOIN
 * to avoid round-trips. Non-collaborators on submitted CAPAs default to VIEWER;
 * non-collaborators on drafts get 403.
 */
export function requireCapaAccess(permission: Permission) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const user = (req as AuthenticatedRequest).user;
    if (!user) return res.status(401).json({ error: 'Authentication required' });

    const rawId = req.params.id as string | undefined;
    const capaId = (res.locals.resolvedCapaId as string | undefined) || rawId;
    if (!capaId) return res.status(400).json({ error: 'CAPA ID required' });

    try {
      const { rows } = await query(
        `SELECT c.id, c.author_id, c.is_submitted,
                cc.role, cc.assigned_phases
         FROM capas c
         LEFT JOIN capa_collaborators cc
           ON cc.capa_id = c.id AND cc.user_id = $2
         WHERE c.id::text = $1 OR c.capa_number = $1`,
        [capaId, user.id],
      );

      if (rows.length === 0) {
        return res.status(404).json({ error: 'CAPA not found' });
      }

      const capa = rows[0];
      const isAuthor = capa.author_id === user.id;

      let role: CollabRole;
      let assignedPhases: number[] = [];

      if (isAuthor) {
        role = 'OWNER';
      } else if (capa.role) {
        role = capa.role as CollabRole;
        const raw = capa.assigned_phases;
        assignedPhases = Array.isArray(raw) ? raw.map(Number) : [];
      } else if (capa.is_submitted) {
        // Non-collaborators can view submitted CAPAs
        role = 'VIEWER';
      } else {
        return res.status(403).json({ error: 'Only the author can access draft CAPAs' });
      }

      if (!hasPermission(role, permission)) {
        return res.status(403).json({
          error: `Your role (${role}) does not have ${permission} access on this CAPA.`,
        });
      }

      (req as CapaAccessRequest).capaAccess = { capaId, role, assignedPhases, isAuthor };
      next();
    } catch (err) {
      console.error('CAPA access check failed:', err);
      res.status(500).json({ error: 'Failed to check CAPA access' });
    }
  };
}

/** Check if the current user can edit a specific phase (CONTRIBUTOR is phase-scoped). */
export function canEditPhase(req: CapaAccessRequest, phase: number): boolean {
  if (req.capaAccess.role === 'OWNER') return true;
  if (req.capaAccess.role !== 'CONTRIBUTOR') return false;
  return req.capaAccess.assignedPhases.includes(phase);
}
