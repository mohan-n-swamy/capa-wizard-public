import { OAuth2Client } from 'google-auth-library';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { query } from '../db/pool';

const ALLOWED_DOMAIN = process.env.ALLOWED_DOMAIN || 'ops.example.org';
const WHITELISTED_EMAILS = (process.env.WHITELISTED_EMAILS || '').split(',').filter(Boolean);
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
const ACCESS_TOKEN_TTL = '8h';
const REFRESH_TOKEN_DAYS = 7;

const oauth2Client = new OAuth2Client(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  process.env.GOOGLE_REDIRECT_URI,
);

export interface TokenPayload {
  id: string;
  email: string;
  name: string;
  department: string | null;
  role: string;
}

/** Build the Google OAuth consent URL */
export function getGoogleAuthUrl(): string {
  return oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: [
      'openid', 'email', 'profile',
      'https://www.googleapis.com/auth/directory.readonly',
    ],
  });
}

/** Exchange auth code for Google tokens, return user info */
export async function exchangeCode(code: string) {
  const { tokens } = await oauth2Client.getToken(code);
  oauth2Client.setCredentials(tokens);

  const ticket = await oauth2Client.verifyIdToken({
    idToken: tokens.id_token!,
    audience: process.env.GOOGLE_CLIENT_ID,
  });

  const payload = ticket.getPayload()!;
  const email = payload.email!;
  const domain = email.split('@')[1];

  if (domain !== ALLOWED_DOMAIN && !WHITELISTED_EMAILS.includes(email)) {
    throw new Error(`Email domain @${domain} is not allowed. Only @${ALLOWED_DOMAIN} accounts can sign in.`);
  }

  return {
    googleId: payload.sub,
    email,
    name: payload.name || email.split('@')[0],
    avatarUrl: payload.picture || null,
    googleAccessToken: tokens.access_token || null,
    googleTokenExpiresAt: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
  };
}

/** Upsert a Google user — create on first login, update on return */
export async function upsertGoogleUser(profile: {
  googleId: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  googleAccessToken?: string | null;
  googleTokenExpiresAt?: Date | null;
}) {
  const { rows } = await query(
    `INSERT INTO users (google_id, email, name, avatar_url, google_access_token, google_token_expires_at, last_login_at)
     VALUES ($1, $2, $3, $4, $5, $6, NOW())
     ON CONFLICT (email) DO UPDATE SET
       google_id = COALESCE(users.google_id, $1),
       name = $3,
       avatar_url = $4,
       google_access_token = COALESCE($5, users.google_access_token),
       google_token_expires_at = COALESCE($6, users.google_token_expires_at),
       last_login_at = NOW()
     RETURNING id, email, name, department, role`,
    [profile.googleId, profile.email, profile.name, profile.avatarUrl,
     profile.googleAccessToken || null, profile.googleTokenExpiresAt || null],
  );

  return rows[0] as TokenPayload;
}

/** Generate JWT access token + opaque refresh token, persist session */
export async function generateTokens(user: TokenPayload) {
  const accessToken = jwt.sign(
    { id: user.id, email: user.email, name: user.name, department: user.department, role: user.role },
    JWT_SECRET,
    { expiresIn: ACCESS_TOKEN_TTL },
  );

  const refreshToken = crypto.randomBytes(48).toString('base64url');
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000);

  await query(
    `INSERT INTO user_sessions (user_id, refresh_token, expires_at) VALUES ($1, $2, $3)`,
    [user.id, refreshToken, expiresAt],
  );

  return { accessToken, refreshToken, expiresAt };
}

/** Verify a JWT access token */
export function verifyToken(token: string): TokenPayload {
  return jwt.verify(token, JWT_SECRET) as TokenPayload;
}

/** Use a refresh token to get a new access token */
export async function refreshAccessToken(refreshToken: string) {
  const { rows } = await query(
    `SELECT s.id, s.user_id, s.expires_at, u.email, u.name, u.department, u.role
     FROM user_sessions s JOIN users u ON s.user_id = u.id
     WHERE s.refresh_token = $1`,
    [refreshToken],
  );

  if (rows.length === 0) throw new Error('Invalid refresh token');

  const session = rows[0];
  if (new Date(session.expires_at) < new Date()) {
    await query(`DELETE FROM user_sessions WHERE id = $1`, [session.id]);
    throw new Error('Refresh token expired');
  }

  const user: TokenPayload = {
    id: session.user_id,
    email: session.email,
    name: session.name,
    department: session.department,
    role: session.role,
  };

  const accessToken = jwt.sign(
    { id: user.id, email: user.email, name: user.name, department: user.department, role: user.role },
    JWT_SECRET,
    { expiresIn: ACCESS_TOKEN_TTL },
  );

  return { accessToken, user };
}

/** Delete a session by refresh token */
export async function revokeSession(refreshToken: string) {
  await query(`DELETE FROM user_sessions WHERE refresh_token = $1`, [refreshToken]);
}

/** Clean up expired sessions (called periodically) */
export async function cleanExpiredSessions() {
  const { rowCount } = await query(`DELETE FROM user_sessions WHERE expires_at < NOW()`);
  if (rowCount && rowCount > 0) {
    console.log(`Cleaned ${rowCount} expired sessions`);
  }
}
