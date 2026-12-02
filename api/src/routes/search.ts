import { Router } from 'express';
import { query } from '../db/pool';
import { parseSearchQuery, hybridSearch } from '../services/search-service';

const router = Router();

// GET /api/search — full-text search with filters and pagination
router.get('/', async (req, res) => {
  try {
    const { q, department, status, page = '1', limit = '20' } = req.query;

    const conditions: string[] = [];
    const params: unknown[] = [];
    let idx = 1;

    // Full-text search — search_vector, title/number, and related content (actions, whys, questions)
    if (q && typeof q === 'string' && q.trim()) {
      conditions.push(`(
        c.search_vector @@ plainto_tsquery('english', $${idx})
        OR c.title ILIKE $${idx + 1}
        OR c.capa_number ILIKE $${idx + 1}
        OR c.summary ILIKE $${idx + 1}
        OR EXISTS (
          SELECT 1 FROM action_items ai
          WHERE ai.capa_id = c.id AND ai.action ILIKE $${idx + 1}
        )
        OR EXISTS (
          SELECT 1 FROM why_entries we
          JOIN five_why_chains fwc ON fwc.id = we.chain_id
          WHERE fwc.capa_id = c.id AND (we.answer ILIKE $${idx + 1} OR we.question ILIKE $${idx + 1})
        )
        OR EXISTS (
          SELECT 1 FROM incident_questions iq
          WHERE iq.capa_id = c.id AND (iq.question ILIKE $${idx + 1} OR iq.answer ILIKE $${idx + 1})
        )
      )`);
      params.push(q.trim(), `%${q.trim()}%`);
      idx += 2;
    }

    // Department filter
    if (department && typeof department === 'string') {
      conditions.push(`c.department = $${idx++}`);
      params.push(department.toUpperCase());
    }

    // Status filter
    if (status && typeof status === 'string') {
      conditions.push(`c.status = $${idx++}`);
      params.push(status.toUpperCase());
    }

    // Exclude closed CAPAs from search by default
    conditions.push(`c.status NOT IN ('CLOSED_EFFECTIVE', 'CLOSED_FOLLOWUP')`);

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    // Pagination
    const pageNum = Math.max(1, parseInt(page as string, 10) || 1);
    const limitNum = Math.min(50, Math.max(1, parseInt(limit as string, 10) || 20));
    const offset = (pageNum - 1) * limitNum;

    // Build ORDER BY: rank by relevance when searching, otherwise by updated_at
    // $1 is always the search text when a query is provided
    const orderBy =
      q && typeof q === 'string' && q.trim()
        ? `ts_rank(c.search_vector, plainto_tsquery('english', $1)) DESC, c.updated_at DESC`
        : 'c.updated_at DESC';

    // Count total matches
    const countResult = await query(
      `SELECT COUNT(*) AS total FROM capas c ${where}`,
      params,
    );
    const total = parseInt(countResult.rows[0].total, 10);

    // Fetch page
    const { rows } = await query(
      `SELECT c.id, c.capa_number, c.title, c.status, c.current_phase,
              c.department, c.incident_date, c.author_id, c.created_at, c.updated_at
       FROM capas c ${where}
       ORDER BY ${orderBy}
       LIMIT $${idx++} OFFSET $${idx++}`,
      [...params, limitNum, offset],
    );

    res.json({
      results: rows,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages: Math.ceil(total / limitNum),
      },
    });
  } catch (err) {
    console.error('Failed to search CAPAs:', err);
    res.status(500).json({ error: 'Failed to search CAPAs' });
  }
});

// GET /api/search/departments — distinct department list for filter dropdown
router.get('/departments', async (_req, res) => {
  try {
    const { rows } = await query(
      `SELECT DISTINCT department FROM capas WHERE department IS NOT NULL ORDER BY department`,
    );
    res.json(rows.map((r: { department: string }) => r.department));
  } catch (err) {
    console.error('Failed to fetch departments:', err);
    res.status(500).json({ error: 'Failed to fetch departments' });
  }
});

// POST /api/search/ai — AI-powered hybrid search (NLP parsing + keyword + semantic)
router.post('/ai', async (req, res) => {
  try {
    const { query: nlQuery, limit } = req.body;
    if (!nlQuery || typeof nlQuery !== 'string' || !nlQuery.trim()) {
      return res.status(400).json({ error: 'query is required' });
    }

    const parsed = await parseSearchQuery(nlQuery.trim());
    const results = await hybridSearch(parsed, limit || 20);
    res.json(results);
  } catch (err) {
    console.error('AI search failed:', err);
    res.status(500).json({ error: 'AI search failed' });
  }
});

export default router;
