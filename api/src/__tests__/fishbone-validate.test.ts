import { describe, it, expect, vi, beforeEach } from "vitest";
import { query } from "../db/pool";

vi.mock("../db/pool", () => ({ query: vi.fn() }));
vi.mock("../ai/orchestrator", () => ({ generateStructuredJSON: vi.fn() }));
vi.mock("../ai/generation-prompts", () => ({
  FISHBONE_SYSTEM_PROMPT: "mock-system-prompt",
  buildFishboneUserPrompt: vi.fn().mockReturnValue("mock-user-prompt"),
}));
vi.mock("../ai/challenge-prompts", () => ({
  CHALLENGE_SYSTEM_PROMPT: "mock-challenge-system-prompt",
  buildChallengeUserPrompt: vi.fn().mockReturnValue("mock-challenge-user-prompt"),
}));

const mockQuery = vi.mocked(query);

// ---------------------------------------------------------------------------
// validateFailurePoint tests
// ---------------------------------------------------------------------------

describe("validateFailurePoint", () => {
  beforeEach(() => vi.clearAllMocks());

  it("marks point as CONFIRMED with user response", async () => {
    const { validateFailurePoint } = await import(
      "../services/fishbone-service"
    );

    const updatedRow = {
      id: "fp-1",
      category_id: "cat-1",
      description: "Lack of training",
      created_from: "AI_SUGGESTED",
      validation_status: "CONFIRMED",
      user_response: "Yes, training exists",
      created_at: new Date(),
    };

    mockQuery.mockResolvedValueOnce({ rows: [updatedRow], rowCount: 1 } as any);

    const result = await validateFailurePoint("fp-1", "CONFIRMED", "Yes, training exists");

    // Assert: UPDATE query sets validation_status and user_response
    const updateCall = mockQuery.mock.calls.find((c) =>
      (c[0] as string).includes("UPDATE failure_points")
    );
    expect(updateCall).toBeDefined();
    expect(updateCall![0]).toContain("SET validation_status = $1");
    expect(updateCall![0]).toContain("user_response = $2");
    expect(updateCall![0]).toContain("WHERE id = $3");
    expect(updateCall![0]).toContain("RETURNING *");
    expect(updateCall![1]).toEqual(["CONFIRMED", "Yes, training exists", "fp-1"]);

    // Assert: returns the updated failure point
    expect(result).toBeDefined();
    expect(result!.validation_status).toBe("CONFIRMED");
    expect(result!.user_response).toBe("Yes, training exists");
  });

  it("marks point as RULED_OUT", async () => {
    const { validateFailurePoint } = await import(
      "../services/fishbone-service"
    );

    const updatedRow = {
      id: "fp-2",
      category_id: "cat-1",
      description: "No escalation process",
      created_from: "USER_ADDED",
      validation_status: "RULED_OUT",
      user_response: null,
      created_at: new Date(),
    };

    mockQuery.mockResolvedValueOnce({ rows: [updatedRow], rowCount: 1 } as any);

    const result = await validateFailurePoint("fp-2", "RULED_OUT");

    // Assert: UPDATE query sets RULED_OUT status
    const updateCall = mockQuery.mock.calls.find((c) =>
      (c[0] as string).includes("UPDATE failure_points")
    );
    expect(updateCall).toBeDefined();
    expect(updateCall![1]).toEqual(["RULED_OUT", undefined, "fp-2"]);

    // Assert: returns updated point with RULED_OUT status
    expect(result).toBeDefined();
    expect(result!.validation_status).toBe("RULED_OUT");
  });

  it("returns null when failure point not found", async () => {
    const { validateFailurePoint } = await import(
      "../services/fishbone-service"
    );

    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    const result = await validateFailurePoint("fp-nonexistent", "CONFIRMED");

    expect(result).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// PATCH /:id/fishbone/failure-points/:fpId/validate route tests
// ---------------------------------------------------------------------------

import request from "supertest";
import express from "express";
import fishboneRouter from "../routes/fishbone";

// Mount the router on a test app
function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/capas", fishboneRouter);
  return app;
}

describe("PATCH /fishbone/failure-points/:fpId/validate route", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects invalid validation_status with 400", async () => {
    const app = createTestApp();
    const res = await request(app)
      .patch("/api/capas/capa-1/fishbone/failure-points/fp-1/validate")
      .send({ validation_status: "INVALID" });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain("CONFIRMED");
    // No DB call should have been made
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("accepts CONFIRMED and calls validateFailurePoint", async () => {
    const app = createTestApp();
    const updatedRow = {
      id: "fp-1",
      validation_status: "CONFIRMED",
      user_response: null,
    };
    mockQuery.mockResolvedValueOnce({ rows: [updatedRow], rowCount: 1 } as any);

    const res = await request(app)
      .patch("/api/capas/capa-1/fishbone/failure-points/fp-1/validate")
      .send({ validation_status: "CONFIRMED" });

    expect(res.status).toBe(200);
    expect(res.body.validation_status).toBe("CONFIRMED");
  });

  it("accepts RULED_OUT and calls validateFailurePoint", async () => {
    const app = createTestApp();
    const updatedRow = {
      id: "fp-2",
      validation_status: "RULED_OUT",
      user_response: "Not a factor",
    };
    mockQuery.mockResolvedValueOnce({ rows: [updatedRow], rowCount: 1 } as any);

    const res = await request(app)
      .patch("/api/capas/capa-1/fishbone/failure-points/fp-2/validate")
      .send({ validation_status: "RULED_OUT", user_response: "Not a factor" });

    expect(res.status).toBe(200);
    expect(res.body.validation_status).toBe("RULED_OUT");
  });
});
