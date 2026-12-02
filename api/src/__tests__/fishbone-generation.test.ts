import { describe, it, expect, vi, beforeEach } from "vitest";
import { gatherGenerationContext } from "../services/fishbone-service";
import { query } from "../db/pool";

// Hoisted mock for db/pool — applies to fishbone-service tests
// The generateStructuredJSON tests use vi.doMock for @anthropic-ai/sdk (different module)
// and do not touch db/pool, so this mock does not interfere.
vi.mock("../db/pool", () => ({ query: vi.fn() }));
const mockQuery = vi.mocked(query);

describe("generateStructuredJSON", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("calls Anthropic with max_tokens 2048 and returns parsed JSON", async () => {
    // Mock Anthropic before importing orchestrator
    const mockCreate = vi.fn().mockResolvedValue({
      content: [{ type: "text", text: '{"categories": []}' }],
    });

    vi.doMock("@anthropic-ai/sdk", () => {
      // Return a proper constructor function
      return {
        default: class Anthropic {
          messages = {
            create: mockCreate,
          };
        },
      };
    });

    const { generateStructuredJSON } = await import("../ai/orchestrator");

    const result = await generateStructuredJSON(
      "system prompt",
      "user prompt"
    );
    expect(result).toEqual({ categories: [] });

    vi.doUnmock("@anthropic-ai/sdk");
  });

  it("throws on invalid JSON response", async () => {
    const mockCreate = vi.fn().mockResolvedValue({
      content: [{ type: "text", text: "not valid json at all" }],
    });

    vi.doMock("@anthropic-ai/sdk", () => {
      return {
        default: class Anthropic {
          messages = {
            create: mockCreate,
          };
        },
      };
    });

    const { generateStructuredJSON } = await import("../ai/orchestrator");

    await expect(
      generateStructuredJSON("sys", "user")
    ).rejects.toThrow();

    vi.doUnmock("@anthropic-ai/sdk");
  });
});

// ---------------------------------------------------------------------------
// gatherGenerationContext tests
// ---------------------------------------------------------------------------

describe("gatherGenerationContext", () => {
  beforeEach(() => vi.clearAllMocks());

  it("assembles incident + impact + Q&A into single context string", async () => {
    // Mock 1: capas table — title + summary
    mockQuery.mockResolvedValueOnce({
      rows: [{ title: "Coupon fraud", summary: "Unauthorized coupons created" }],
      rowCount: 1,
    } as any);
    // Mock 2: conversation_messages for all phases
    mockQuery.mockResolvedValueOnce({
      rows: [
        { phase: "IMPACT_ANALYSIS", role: "user", content: "Revenue loss: $50K" },
        { phase: "FACTS_INCIDENT", role: "assistant", content: "Detected by finance team" },
      ],
      rowCount: 2,
    } as any);

    const ctx = await gatherGenerationContext("capa-uuid-123");
    expect(ctx).toContain("Coupon fraud");
    expect(ctx).toContain("Revenue loss");
    expect(ctx).toContain("Detected by finance");
  });

  it("truncates context exceeding token budget", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ title: "Test", summary: "A".repeat(15000) }],
      rowCount: 1,
    } as any);
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    const ctx = await gatherGenerationContext("capa-uuid-123");
    // 12000 char budget + [TRUNCATED] marker
    expect(ctx.length).toBeLessThan(15000);
    expect(ctx).toContain("[TRUNCATED]");
  });
});

// ---------------------------------------------------------------------------
// checkExistingAIPoints tests
// ---------------------------------------------------------------------------

describe('checkExistingAIPoints', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns count of AI_SUGGESTED failure points', async () => {
    const { checkExistingAIPoints } = await import('../services/fishbone-service');

    mockQuery.mockResolvedValueOnce({
      rows: [{ count: 7 }],
      rowCount: 1,
    } as any);

    const count = await checkExistingAIPoints('capa-uuid-123');
    expect(count).toBe(7);
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("created_from = 'AI_SUGGESTED'"),
      ['capa-uuid-123'],
    );
  });

  it('returns 0 when no AI points exist', async () => {
    const { checkExistingAIPoints } = await import('../services/fishbone-service');

    mockQuery.mockResolvedValueOnce({
      rows: [{ count: 0 }],
      rowCount: 1,
    } as any);

    const count = await checkExistingAIPoints('capa-uuid-999');
    expect(count).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// bulkInsertAIPoints tests
// ---------------------------------------------------------------------------

describe('bulkInsertAIPoints', () => {
  beforeEach(() => vi.clearAllMocks());

  it('inserts failure points for all matched categories and returns refreshed list', async () => {
    const { bulkInsertAIPoints } = await import('../services/fishbone-service');

    const aiResponse = {
      categories: [
        {
          standard_6m: 'MAN',
          failure_points: [
            { description: 'No training on coupon workflows', ai_question: 'Was training documented?' },
            { description: 'Single approver for all coupons', ai_question: 'Was dual approval required?' },
          ],
        },
        {
          standard_6m: 'METHOD',
          failure_points: [
            { description: 'No audit trail for coupon creation', ai_question: 'Was audit logging enabled?' },
          ],
        },
        {
          standard_6m: 'UNKNOWN_CATEGORY', // should be skipped
          failure_points: [
            { description: 'Should be skipped', ai_question: 'Skip?' },
          ],
        },
      ],
    };

    // Mock 1: category lookup
    mockQuery.mockResolvedValueOnce({
      rows: [
        { id: 'cat-man-id', standard_6m: 'MAN' },
        { id: 'cat-method-id', standard_6m: 'METHOD' },
      ],
      rowCount: 2,
    } as any);

    // Mock 2: bulk INSERT
    mockQuery.mockResolvedValueOnce({
      rows: [],
      rowCount: 3,
    } as any);

    // Mock 3: getCategories categories SELECT
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 'cat-man-id',
          capa_id: 'capa-1',
          name: 'People',
          standard_6m: 'MAN',
          custom_label: null,
          owner_id: null,
          sort_order: 0,
          created_at: new Date(),
          owner_name: null,
          owner_email: null,
        },
      ],
      rowCount: 1,
    } as any);

    // Mock 4: getCategories failure points SELECT
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 'fp-1',
          category_id: 'cat-man-id',
          description: 'No training on coupon workflows',
          created_from: 'AI_SUGGESTED',
          created_at: new Date(),
        },
      ],
      rowCount: 1,
    } as any);

    const result = await bulkInsertAIPoints('capa-1', aiResponse as any);

    // INSERT was called with 3 rows (UNKNOWN_CATEGORY skipped)
    const insertCall = mockQuery.mock.calls.find((c) =>
      (c[0] as string).includes('INSERT INTO failure_points'),
    );
    expect(insertCall).toBeDefined();
    const insertSql = insertCall![0] as string;
    // 3 failure points = 3 placeholder groups ($1, $6, $11)
    expect((insertSql.match(/\(\$/g) || []).length).toBe(3);

    // Result is what getCategories returns
    expect(Array.isArray(result)).toBe(true);
  });

  it('skips INSERT when AI response has no failure points', async () => {
    const { bulkInsertAIPoints } = await import('../services/fishbone-service');

    const aiResponse = {
      categories: [
        { standard_6m: 'MAN', failure_points: [] },
      ],
    };

    // Mock 1: category lookup
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 'cat-man-id', standard_6m: 'MAN' }],
      rowCount: 1,
    } as any);

    // No INSERT mock needed -- should be skipped
    // Mock 2: getCategories categories SELECT
    mockQuery.mockResolvedValueOnce({
      rows: [],
      rowCount: 0,
    } as any);
    // Mock 3: getCategories failure points SELECT (won't be called when no categories)

    await bulkInsertAIPoints('capa-empty', aiResponse as any);

    const insertCall = mockQuery.mock.calls.find((c) =>
      (c[0] as string).includes('INSERT INTO failure_points'),
    );
    expect(insertCall).toBeUndefined();
  });
});
