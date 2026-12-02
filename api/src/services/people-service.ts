import { query } from '../db/pool';

const PEOPLE_API_BASE = 'https://people.googleapis.com/v1';

export interface PersonResult {
  name: string;
  email: string;
  avatarUrl: string | null;
  source: 'google' | 'local';
}

/**
 * Search Google Workspace directory for people matching a query.
 * Falls back to local users table when the Google token is missing or expired.
 */
export async function searchPeople(
  searchQuery: string,
  userId: string,
): Promise<PersonResult[]> {
  if (!searchQuery || searchQuery.trim().length < 2) return [];

  // Try Google People API first
  const token = await getGoogleToken(userId);
  if (token) {
    try {
      return await searchGoogleDirectory(searchQuery, token);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn('Google People API failed, falling back to local search:', message);
    }
  }

  // Fallback: search local users table
  return searchLocalUsers(searchQuery);
}

/** Retrieve the stored Google access token if it hasn't expired */
async function getGoogleToken(userId: string): Promise<string | null> {
  const { rows } = await query(
    `SELECT google_access_token, google_token_expires_at
     FROM users WHERE id = $1`,
    [userId],
  );

  if (rows.length === 0) return null;

  const { google_access_token, google_token_expires_at } = rows[0];
  if (!google_access_token) return null;

  // Token expired — can't refresh without oauth2Client re-auth
  if (google_token_expires_at && new Date(google_token_expires_at) < new Date()) {
    return null;
  }

  return google_access_token;
}

/** Search Google Workspace directory via People API */
async function searchGoogleDirectory(
  searchQuery: string,
  accessToken: string,
): Promise<PersonResult[]> {
  const params = new URLSearchParams({
    query: searchQuery,
    readMask: 'names,emailAddresses,photos',
    pageSize: '10',
    sources: 'DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE',
  });

  const res = await fetch(
    `${PEOPLE_API_BASE}/people:searchDirectoryPeople?${params}`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`People API ${res.status}: ${body}`);
  }

  const data = await res.json();
  const people: PersonResult[] = [];

  for (const person of data.people || []) {
    const name = person.names?.[0]?.displayName || 'Unknown';
    const email = person.emailAddresses?.[0]?.value;
    const avatarUrl = person.photos?.[0]?.url || null;

    if (email) {
      people.push({ name, email, avatarUrl, source: 'google' });
    }
  }

  return people;
}

/** Fallback: search local users table via ILIKE */
async function searchLocalUsers(searchQuery: string): Promise<PersonResult[]> {
  const pattern = `%${searchQuery}%`;
  const { rows } = await query(
    `SELECT name, email, avatar_url
     FROM users
     WHERE name ILIKE $1 OR email ILIKE $1
     ORDER BY name
     LIMIT 10`,
    [pattern],
  );

  return rows.map((r) => ({
    name: r.name,
    email: r.email,
    avatarUrl: r.avatar_url,
    source: 'local' as const,
  }));
}

/**
 * Ensure a person from Google directory exists in our users table.
 * Called when adding a collaborator who hasn't logged in yet.
 * Returns the user's UUID.
 */
export async function ensureUserExists(person: PersonResult): Promise<string> {
  const { rows } = await query(
    `INSERT INTO users (email, name, avatar_url)
     VALUES ($1, $2, $3)
     ON CONFLICT (email) DO UPDATE SET
       name = COALESCE(EXCLUDED.name, users.name),
       avatar_url = COALESCE(EXCLUDED.avatar_url, users.avatar_url)
     RETURNING id`,
    [person.email, person.name, person.avatarUrl],
  );

  return rows[0].id;
}
