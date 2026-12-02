import { query } from '../db/pool';
import Anthropic from '@anthropic-ai/sdk';
import { generateEmbedding } from './embedding-service';

// ── Types ──────────────────────────────────────────────────────────

export interface ParsedQuery {
  keywords: string[];
  department?: string;
  dateRange?: { from?: string; to?: string };
  status?: string;
  severity?: string;
}

export interface SearchResult {
  id: string;
  capa_number: string;
  title: string;
  department: string;
  status: string;
  incident_date: string | null;
  summary: string | null;
  match_type: 'keyword' | 'semantic' | 'both';
  score: number;
}

export interface AISearchResponse {
  parsed: ParsedQuery;
  results: SearchResult[];
  total: number;
}

// ── Claude Client ──────────────────────────────────────────────────

let anthropic: Anthropic | null = null;

function getAnthropic(): Anthropic {
  if (!anthropic) {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new Error('ANTHROPIC_API_KEY not set');
    anthropic = new Anthropic({ apiKey });
  }
  return anthropic;
}

// ── Query Parsing ──────────────────────────────────────────────────

/**
 * Use Claude to parse a natural language CAPA search query into structured filters.
 * Example: "packaging failures last quarter in Operations" →
 *   { keywords: ["packaging", "failures"], department: "Operations", dateRange: { from: "2025-10-01", to: "2025-12-31" } }
 */
export async function parseSearchQuery(naturalLanguageQuery: string): Promise<ParsedQuery> {
  const client = getAnthropic();

  const today = new Date().toISOString().split('T')[0];

  const response = await client.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 300,
    messages: [{
      role: 'user',
      content: `Parse this CAPA search query into structured filters. Today's date is ${today}.

Return ONLY valid JSON (no markdown, no explanation):
{
  "keywords": ["word1", "word2"],
  "department": "Department Name or null",
  "dateRange": { "from": "YYYY-MM-DD or null", "to": "YYYY-MM-DD or null" },
  "status": "draft|submitted|in_review|approved|closed or null",
  "severity": "critical|high|medium|low or null"
}

Rules:
- Extract meaningful search keywords (not stopwords)
- Resolve relative dates ("last quarter", "past month", "this year") to actual ISO dates
- Department names: Quality, Operations, Production, Packaging, Laboratory, Logistics, Supply Chain
- If no filter applies, set to null

Query: "${naturalLanguageQuery}"`,
    }],
  });

  try {
    const text = response.content[0].type === 'text' ? response.content[0].text : '';
    // Strip any markdown code fences if Claude wraps them
    const cleaned = text.replace(/```json?\n?/g, '').replace(/```/g, '').trim();
    const parsed: ParsedQuery = JSON.parse(cleaned);

    // Ensure keywords is always an array
    if (!Array.isArray(parsed.keywords)) parsed.keywords = [];

    // Clean nulls from dateRange
    if (parsed.dateRange) {
      if (!parsed.dateRange.from && !parsed.dateRange.to) delete (parsed as any).dateRange;
    }
    if (parsed.status === null || parsed.status === undefined) delete parsed.status;
    if (parsed.department === null || parsed.department === undefined) delete parsed.department;
    if (parsed.severity === null || parsed.severity === undefined) delete parsed.severity;

    return parsed;
  } catch {
    // Fallback: treat the whole query as keywords
    return {
      keywords: naturalLanguageQuery.split(/\s+/).filter(w => w.length > 2),
    };
  }
}

// ── Hybrid Search ──────────────────────────────────────────────────

const KEYWORD_WEIGHT = 0.6;
const SEMANTIC_WEIGHT = 0.4;

/**
 * Hybrid search combining keyword FTS (0.6 weight) + semantic cosine (0.4 weight).
 * Falls back to keyword-only if embedding model is unavailable.
 */
export async function hybridSearch(
  parsed: ParsedQuery,
  limit = 20
): Promise<AISearchResponse> {
  // Run both search legs in parallel
  const [keywordResults, semanticResults] = await Promise.all([
    keywordSearch(parsed, limit * 2),
    semanticSearch(parsed, limit * 2).catch(() => [] as SearchResult[]),
  ]);

  // Merge by CAPA id, combining scores
  const merged = new Map<string, SearchResult>();

  for (const r of keywordResults) {
    merged.set(r.id, { ...r, score: r.score * KEYWORD_WEIGHT, match_type: 'keyword' });
  }

  for (const r of semanticResults) {
    const existing = merged.get(r.id);
    if (existing) {
      existing.score += r.score * SEMANTIC_WEIGHT;
      existing.match_type = 'both';
    } else {
      merged.set(r.id, { ...r, score: r.score * SEMANTIC_WEIGHT, match_type: 'semantic' });
    }
  }

  // Sort by combined score descending
  const results = Array.from(merged.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(r => ({ ...r, score: parseFloat(r.score.toFixed(3)) }));

  return { parsed, results, total: results.length };
}

/**
 * Keyword leg: PostgreSQL full-text search on the existing search_vector column.
 */
async function keywordSearch(parsed: ParsedQuery, limit: number): Promise<SearchResult[]> {
  const conditions: string[] = [`c.status NOT IN ('CLOSED_EFFECTIVE', 'CLOSED_FOLLOWUP')`];
  const params: any[] = [];
  let idx = 1;

  // Full-text search on keywords — also search action items, whys, questions
  if (parsed.keywords.length > 0) {
    const tsquery = parsed.keywords.map(k => k.replace(/[^\w]/g, '')).filter(Boolean).join(' & ');
    const likePattern = parsed.keywords.map(k => `%${k}%`);
    const keywordConditions: string[] = [];

    if (tsquery) {
      keywordConditions.push(`c.search_vector @@ to_tsquery('english', $${idx})`);
      params.push(tsquery);
      idx++;
    }

    // ILIKE fallback across all content using first keyword
    const firstKw = parsed.keywords[0];
    params.push(`%${firstKw}%`);
    const likeIdx = idx++;
    keywordConditions.push(
      `c.title ILIKE $${likeIdx}`,
      `c.capa_number ILIKE $${likeIdx}`,
      `EXISTS (SELECT 1 FROM action_items ai WHERE ai.capa_id = c.id AND ai.action ILIKE $${likeIdx})`,
      `EXISTS (SELECT 1 FROM why_entries we JOIN five_why_chains fwc ON fwc.id = we.chain_id WHERE fwc.capa_id = c.id AND (we.answer ILIKE $${likeIdx} OR we.question ILIKE $${likeIdx}))`,
      `EXISTS (SELECT 1 FROM incident_questions iq WHERE iq.capa_id = c.id AND (iq.question ILIKE $${likeIdx} OR iq.answer ILIKE $${likeIdx}))`,
    );
    void likePattern;

    if (keywordConditions.length > 0) {
      conditions.push(`(${keywordConditions.join(' OR ')})`);
    }
  }

  // Structured filters
  if (parsed.department) {
    conditions.push(`c.department ILIKE $${idx}`);
    params.push(`%${parsed.department}%`);
    idx++;
  }
  if (parsed.status) {
    conditions.push(`c.status = $${idx}`);
    params.push(parsed.status);
    idx++;
  }
  if (parsed.dateRange?.from) {
    conditions.push(`c.incident_date >= $${idx}`);
    params.push(parsed.dateRange.from);
    idx++;
  }
  if (parsed.dateRange?.to) {
    conditions.push(`c.incident_date <= $${idx}`);
    params.push(parsed.dateRange.to);
    idx++;
  }

  // Build score expression
  const hasKeywords = parsed.keywords.length > 0;
  const scoreExpr = hasKeywords
    ? `ts_rank(c.search_vector, to_tsquery('english', $1))`
    : '1.0';

  const sql = `
    SELECT c.id, c.capa_number, c.title, c.department, c.status,
           c.incident_date, c.summary,
           ${scoreExpr} AS score
    FROM capas c
    WHERE ${conditions.join(' AND ')}
    ORDER BY ${hasKeywords ? 'score DESC' : 'c.created_at DESC'}
    LIMIT $${idx}
  `;
  params.push(limit);

  const { rows } = await query(sql, params);
  return rows.map(r => ({
    ...r,
    match_type: 'keyword' as const,
    score: parseFloat(Number(r.score).toFixed(3)),
  }));
}

/**
 * Semantic leg: embed the query text, cosine similarity against all CAPA embeddings.
 */
async function semanticSearch(parsed: ParsedQuery, limit: number): Promise<SearchResult[]> {
  // Build query text from keywords + any context
  const queryText = [
    ...parsed.keywords,
    parsed.department ? `department: ${parsed.department}` : '',
    parsed.status ? `status: ${parsed.status}` : '',
  ].filter(Boolean).join(' ');

  if (!queryText) return [];

  const embedding = await generateEmbedding(queryText);
  const vectorStr = `[${embedding.join(',')}]`;

  const conditions: string[] = [
    `c.status NOT IN ('CLOSED_EFFECTIVE', 'CLOSED_FOLLOWUP')`,
    'c.embedding IS NOT NULL',
  ];
  const params: any[] = [vectorStr];
  let idx = 2;

  // Apply structured filters even in semantic search
  if (parsed.department) {
    conditions.push(`c.department ILIKE $${idx}`);
    params.push(`%${parsed.department}%`);
    idx++;
  }
  if (parsed.status) {
    conditions.push(`c.status = $${idx}`);
    params.push(parsed.status);
    idx++;
  }
  if (parsed.dateRange?.from) {
    conditions.push(`c.incident_date >= $${idx}`);
    params.push(parsed.dateRange.from);
    idx++;
  }
  if (parsed.dateRange?.to) {
    conditions.push(`c.incident_date <= $${idx}`);
    params.push(parsed.dateRange.to);
    idx++;
  }

  const sql = `
    SELECT c.id, c.capa_number, c.title, c.department, c.status,
           c.incident_date, c.summary,
           1 - (c.embedding <=> $1::vector) AS score
    FROM capas c
    WHERE ${conditions.join(' AND ')}
      AND (c.embedding <=> $1::vector) < 0.5
    ORDER BY c.embedding <=> $1::vector
    LIMIT $${idx}
  `;
  params.push(limit);

  const { rows } = await query(sql, params);
  return rows.map(r => ({
    ...r,
    match_type: 'semantic' as const,
    score: parseFloat(Number(r.score).toFixed(3)),
  }));
}
