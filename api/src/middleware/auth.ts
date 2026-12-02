import type { Request, Response, NextFunction } from 'express';
import { verifyToken, refreshAccessToken, type TokenPayload } from '../services/auth-service';

export interface AuthenticatedRequest extends Request {
  user: TokenPayload;
}

const COOKIE_NAME = 'capa_session';
const REFRESH_COOKIE = 'capa_refresh';

/** Extract JWT from cookie or Authorization header, attach user to req */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  try {
    // 1. Try access token from cookie or Bearer header
    let token = req.cookies?.[COOKIE_NAME];
    if (!token) {
      const authHeader = req.headers.authorization;
      if (authHeader?.startsWith('Bearer ')) {
        token = authHeader.slice(7);
      }
    }

    if (token) {
      try {
        (req as AuthenticatedRequest).user = verifyToken(token);
        return next();
      } catch {
        // Access token expired — try refresh below
      }
    }

    // 2. Try refresh token
    const refreshToken = req.cookies?.[REFRESH_COOKIE];
    if (refreshToken) {
      const { accessToken, user } = await refreshAccessToken(refreshToken);

      // Set new access token cookie
      res.cookie(COOKIE_NAME, accessToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 8 * 60 * 60 * 1000, // 8h
      });

      (req as AuthenticatedRequest).user = user;
      return next();
    }

    res.status(401).json({ error: 'Authentication required' });
  } catch (err) {
    console.error('Auth middleware error:', err);
    res.status(401).json({ error: 'Authentication failed' });
  }
}

/** Require specific role(s) — must come after requireAuth */
export function requireRole(...roles: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = (req as AuthenticatedRequest).user;
    if (!user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (!roles.includes(user.role)) {
      return res.status(403).json({ error: `Requires one of: ${roles.join(', ')}` });
    }
    next();
  };
}
