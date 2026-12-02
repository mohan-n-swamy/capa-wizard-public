import { Router } from 'express';
import {
  getGoogleAuthUrl,
  exchangeCode,
  upsertGoogleUser,
  generateTokens,
  revokeSession,
  verifyToken,
  refreshAccessToken,
} from '../services/auth-service';

const router = Router();

const COOKIE_OPTS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
};

// GET /auth/google — redirect to Google consent screen
router.get('/google', (_req, res) => {
  const url = getGoogleAuthUrl();
  res.redirect(url);
});

// GET /auth/google/callback — handle OAuth callback
router.get('/google/callback', async (req, res) => {
  const { code } = req.query;

  if (!code || typeof code !== 'string') {
    return res.redirect('/?error=missing_code');
  }

  try {
    const profile = await exchangeCode(code);
    const user = await upsertGoogleUser(profile);
    const { accessToken, refreshToken, expiresAt } = await generateTokens(user);

    res.cookie('capa_session', accessToken, {
      ...COOKIE_OPTS,
      maxAge: 8 * 60 * 60 * 1000, // 8h
    });

    res.cookie('capa_refresh', refreshToken, {
      ...COOKIE_OPTS,
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7d
      path: '/api/auth', // only sent on auth routes
    });

    // Redirect to app after successful login
    res.redirect('/');
  } catch (err: any) {
    console.error('OAuth callback error:', err);
    const message = encodeURIComponent(err.message || 'Login failed');
    res.redirect(`/login?error=${message}`);
  }
});

// POST /auth/logout — clear session
router.post('/logout', async (req, res) => {
  const refreshToken = req.cookies?.capa_refresh;

  if (refreshToken) {
    await revokeSession(refreshToken).catch(() => {});
  }

  res.clearCookie('capa_session');
  res.clearCookie('capa_refresh', { path: '/api/auth' });
  res.json({ ok: true });
});

// GET /auth/me — get current user from token
router.get('/me', async (req, res) => {
  try {
    // Try access token
    let token = req.cookies?.capa_session;
    if (!token) {
      const authHeader = req.headers.authorization;
      if (authHeader?.startsWith('Bearer ')) {
        token = authHeader.slice(7);
      }
    }

    if (token) {
      try {
        const user = verifyToken(token);
        return res.json(user);
      } catch {
        // expired — try refresh
      }
    }

    // Try refresh
    const refreshToken = req.cookies?.capa_refresh;
    if (refreshToken) {
      const { accessToken, user } = await refreshAccessToken(refreshToken);

      res.cookie('capa_session', accessToken, {
        ...COOKIE_OPTS,
        maxAge: 8 * 60 * 60 * 1000,
      });

      return res.json(user);
    }

    res.status(401).json({ error: 'Not authenticated' });
  } catch (err) {
    console.error('Auth /me error:', err);
    res.status(401).json({ error: 'Not authenticated' });
  }
});

// POST /auth/refresh — explicit refresh endpoint
router.post('/refresh', async (req, res) => {
  const refreshToken = req.cookies?.capa_refresh;

  if (!refreshToken) {
    return res.status(401).json({ error: 'No refresh token' });
  }

  try {
    const { accessToken, user } = await refreshAccessToken(refreshToken);

    res.cookie('capa_session', accessToken, {
      ...COOKIE_OPTS,
      maxAge: 8 * 60 * 60 * 1000,
    });

    res.json(user);
  } catch (err: any) {
    res.clearCookie('capa_session');
    res.clearCookie('capa_refresh', { path: '/api/auth' });
    res.status(401).json({ error: err.message });
  }
});

export default router;
