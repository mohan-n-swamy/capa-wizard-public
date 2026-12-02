import { Pool } from 'pg';

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgresql://localhost:5432/capa_wizard',
});

export async function query(text: string, params?: unknown[]) {
  return pool.query(text, params);
}
