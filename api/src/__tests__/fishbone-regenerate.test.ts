import { describe, it, expect, vi, beforeEach } from "vitest";
import { query } from "../db/pool";

// Hoisted mocks for db/pool and AI modules — isolated from fishbone-generation.test.ts
vi.mock("../db/pool", () => ({ query: vi.fn() }));
vi.mock("../ai/orchestrator", () => ({ generateStructuredJSON: vi.fn() }));
vi.mock("../ai/generation-prompts", () => ({
  FISHBONE_SYSTEM_PROMPT: "mock-system-prompt",
  buildFishboneUserPrompt: vi.fn().mockReturnValue("mock-user-prompt"),
}));

const mockQuery = vi.mocked(query);

// ---------------------------------------------------------------------------
// regenerateAIPoints tests
// ---------------------------------------------------------------------------

describe("regenerateAIPoints", () => {
  beforeEach(() => vi.clearAllMocks());

  it("deletes AI_SUGGESTED points then regenerates", async () => {
    const { regenerateAIPoints } = await import("../services/fishbone-service");
    const { generateStructuredJSON } = await import("../ai/orchestrator");
    const { buildFishboneUserPrompt } = await import("../ai/generation-prompts");
    const mockGenerateJSON = vi.mocked(generateStructuredJSON);
    const mockBuildPrompt = vi.mocked(buildFishboneUserPrompt);

    mockGenerateJSON.mockResolvedValueOnce({
      categories: [
        {
          standard_6m: "MAN",
          failure_points: [
            {
              description: "Lack of training",
              ai_question: "Was training provided?",
            },
          ],
        },
      ],
    });
    mockBuildPrompt.mockReturnValueOnce("mock-user-prompt");

    // Mock 1: DELETE query
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 3 } as any);

    // Mock 2: gatherGenerationContext — capas query
    mockQuery.mockResolvedValueOnce({
      rows: [{ title: "Test Incident", summary: "A summary" }],
      rowCount: 1,
    } as any);

    // Mock 3: gatherGenerationContext — conversation_messages query
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    // Mock 4: bulkInsertAIPoints — category lookup
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: "cat-man-id", standard_6m: "MAN" }],
      rowCount: 1,
    } as any);

    // Mock 5: bulkInsertAIPoints — bulk INSERT
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 } as any);

    // Mock 6: getCategories — categories SELECT
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: "cat-man-id",
          capa_id: "capa-regen-1",
          name: "People",
          standard_6m: "MAN",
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

    // Mock 7: getCategories — failure points SELECT
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: "fp-new-1",
          category_id: "cat-man-id",
          description: "Lack of training",
          created_from: "AI_SUGGESTED",
          created_at: new Date(),
        },
      ],
      rowCount: 1,
    } as any);

    const result = await regenerateAIPoints("capa-regen-1");

    // Assert: DELETE query was called with created_from = 'AI_SUGGESTED'
    const deleteCall = mockQuery.mock.calls.find((c) =>
      (c[0] as string).includes("DELETE FROM failure_points")
    );
    expect(deleteCall).toBeDefined();
    expect(deleteCall![0]).toContain("created_from = 'AI_SUGGESTED'");
    expect(deleteCall![1]).toEqual(["capa-regen-1"]);

    // Assert: returns fresh categories
    expect(Array.isArray(result)).toBe(true);
    expect(result[0].failure_points[0].description).toBe("Lack of training");
  });

  it("preserves USER_ADDED failure points", async () => {
    const { regenerateAIPoints } = await import("../services/fishbone-service");
    const { generateStructuredJSON } = await import("../ai/orchestrator");
    const { buildFishboneUserPrompt } = await import("../ai/generation-prompts");
    const mockGenerateJSON = vi.mocked(generateStructuredJSON);
    const mockBuildPrompt = vi.mocked(buildFishboneUserPrompt);

    mockGenerateJSON.mockResolvedValueOnce({ categories: [] });
    mockBuildPrompt.mockReturnValueOnce("mock-user-prompt");

    // Mock 1: DELETE — only AI_SUGGESTED rows deleted
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 2 } as any);

    // Mock 2: gatherGenerationContext — capas query
    mockQuery.mockResolvedValueOnce({
      rows: [{ title: "Test", summary: "Summary" }],
      rowCount: 1,
    } as any);

    // Mock 3: gatherGenerationContext — conversation_messages query
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    // Mock 4: bulkInsertAIPoints — category lookup (empty, no fp to insert)
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    // Mock 5: getCategories — categories SELECT (empty)
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await regenerateAIPoints("capa-preserve-1");

    // Assert: DELETE WHERE clause contains 'AI_SUGGESTED' but NOT 'USER_ADDED'
    const deleteCall = mockQuery.mock.calls.find((c) =>
      (c[0] as string).includes("DELETE FROM failure_points")
    );
    expect(deleteCall).toBeDefined();
    const deleteSql = deleteCall![0] as string;
    expect(deleteSql).toContain("created_from = 'AI_SUGGESTED'");
    expect(deleteSql).not.toContain("USER_ADDED");
  });
});
