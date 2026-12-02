import { query } from '../db/pool';

/* ── Types ── */

export type ReviewDecision = 'APPROVED' | 'REJECTED' | 'REWORK_REQUESTED';

export interface BarRaiserReview {
  id: string;
  capa_id: string;
  reviewer_id: string | null;
  reviewer_name: string | null;
  decision: ReviewDecision;
  comments: string | null;
  five_why_chain_id: string | null;
  created_at: string;
}

export interface CreateReviewInput {
  reviewer_id?: string;
  decision: ReviewDecision;
  comments?: string;
}

export interface CAPASummary {
  capa_id: string;
  incident_summary: string | null;
  root_causes: string[];
  action_count: { detection: number; prevention: number };
  open_actions: number;
  fishbone_categories: string[];
}

/* ── Queries ── */

export async function getReviews(capaId: string): Promise<BarRaiserReview[]> {
  const { rows } = await query(
    `SELECT r.*, u.name AS reviewer_name
     FROM bar_raiser_reviews r
     LEFT JOIN users u ON u.id = r.reviewer_id
     WHERE r.capa_id = $1
     ORDER BY r.created_at DESC`,
    [capaId],
  );
  return rows;
}

export async function getReview(reviewId: string): Promise<BarRaiserReview> {
  const { rows, rowCount } = await query(
    `SELECT r.*, u.name AS reviewer_name
     FROM bar_raiser_reviews r
     LEFT JOIN users u ON u.id = r.reviewer_id
     WHERE r.id = $1`,
    [reviewId],
  );
  if (rowCount === 0) throw new Error('Review not found');
  return rows[0];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function createReview(
  capaId: string,
  input: CreateReviewInput,
): Promise<BarRaiserReview> {
  let reviewerId: string | null = null;
  if (input.reviewer_id) {
    if (UUID_RE.test(input.reviewer_id)) {
      reviewerId = input.reviewer_id;
    } else {
      // Treat as email — look up user
      const { rows } = await query(`SELECT id FROM users WHERE email = $1`, [input.reviewer_id]);
      reviewerId = rows[0]?.id ?? null;
    }
  }
  const { rows } = await query(
    `INSERT INTO bar_raiser_reviews (capa_id, reviewer_id, decision, comments)
     VALUES ($1, $2, $3, $4)
     RETURNING *`,
    [capaId, reviewerId, input.decision, input.comments ?? null],
  );
  return rows[0];
}

export async function updateReview(
  reviewId: string,
  input: Partial<CreateReviewInput>,
): Promise<BarRaiserReview> {
  const sets: string[] = [];
  const vals: unknown[] = [];
  let idx = 1;

  if (input.decision !== undefined) { sets.push(`decision = $${idx++}`); vals.push(input.decision); }
  if (input.comments !== undefined) { sets.push(`comments = $${idx++}`); vals.push(input.comments); }
  if (input.decision !== undefined) { sets.push(`reviewed_at = NOW()`); }

  if (sets.length === 0) throw new Error('No fields to update');

  vals.push(reviewId);
  const { rows, rowCount } = await query(
    `UPDATE bar_raiser_reviews SET ${sets.join(', ')} WHERE id = $${idx} RETURNING *`,
    vals,
  );
  if (rowCount === 0) throw new Error('Review not found');
  return rows[0];
}

/** Build a summary of the entire CAPA for the review panel */
export async function buildCAPASummary(capaId: string): Promise<CAPASummary> {
  // Incident description from capa record
  const { rows: capaRows } = await query(
    `SELECT title, summary FROM capas WHERE id = $1`, [capaId],
  );

  // Root causes from completed 5-Why chains
  const { rows: rootCauses } = await query(
    `SELECT root_cause FROM five_why_chains
     WHERE capa_id = $1 AND status = 'COMPLETE' AND root_cause IS NOT NULL`,
    [capaId],
  );

  // Action item counts
  const { rows: actionStats } = await query(
    `SELECT
       COUNT(*) FILTER (WHERE type = 'DETECTION') as detection,
       COUNT(*) FILTER (WHERE type = 'PREVENTION') as prevention,
       COUNT(*) FILTER (WHERE status = 'OPEN') as open_count
     FROM action_items WHERE capa_id = $1`,
    [capaId],
  );

  // Fishbone categories used
  const { rows: fishboneRows } = await query(
    `SELECT DISTINCT name FROM fishbone_categories WHERE capa_id = $1 ORDER BY name`,
    [capaId],
  );

  const stats = actionStats[0] || { detection: 0, prevention: 0, open_count: 0 };

  return {
    capa_id: capaId,
    incident_summary: capaRows[0]?.summary ?? capaRows[0]?.title ?? null,
    root_causes: rootCauses.map((r: { root_cause: string }) => r.root_cause),
    action_count: {
      detection: Number(stats.detection),
      prevention: Number(stats.prevention),
    },
    open_actions: Number(stats.open_count),
    fishbone_categories: fishboneRows.map((r: { name: string }) => r.name),
  };
}
