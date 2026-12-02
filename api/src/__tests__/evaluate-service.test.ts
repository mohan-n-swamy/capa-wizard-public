import { describe, it, expect, vi, beforeEach } from 'vitest';

// Hoisted mock for db/pool
vi.mock('../db/pool', () => ({
  query: vi.fn(),
}));

import { query } from '../db/pool';

const mockQuery = vi.mocked(query);

describe('evaluatePhase', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it('returns passed:true for phases with no criteria', async () => {
    // Phases like TRACKING, REVIEW, etc. have no evaluation criteria
    // They should auto-pass without any DB or Claude calls
    const { evaluatePhase } = await import('../services/evaluate-service');
    const result = await evaluatePhase('capa-1', 'TRACKING');
    expect(result.passed).toBe(true);
    expect(result.cards).toHaveLength(0);
  });

  it('returns issue cards when Claude returns failed evaluation', async () => {
    // Mock Anthropic before importing
    const mockCreate = vi.fn().mockResolvedValue({
      content: [{
        type: 'text',
        text: '{"passed":false,"cards":[{"id":"c1","type":"issue","field":"title","message":"Title is empty"}]}',
      }],
    });

    vi.doMock('@anthropic-ai/sdk', () => {
      return {
        default: class Anthropic {
          messages = {
            create: mockCreate,
          };
        },
      };
    });

    const { evaluatePhase } = await import('../services/evaluate-service');

    // Mock the CAPA data fetch
    mockQuery.mockResolvedValueOnce({
      rows: [{
        id: 'capa-1',
        title: null,
        department: null,
        line_head_id: null,
        incident_date: null,
        due_date: null,
      }],
      rowCount: 1,
    } as any);

    // Mock the INSERT that persists the pass state
    mockQuery.mockResolvedValueOnce({
      rows: [],
      rowCount: 1,
    } as any);

    const result = await evaluatePhase('capa-1', 'INITIATION');

    expect(result.passed).toBe(false);
    expect(result.cards).toHaveLength(1);
    expect(result.cards[0].field).toBe('title');
    expect(result.cards[0].type).toBe('issue');

    vi.doUnmock('@anthropic-ai/sdk');
  });

  it('handles markdown-fenced JSON response', async () => {
    // Test that the service strips markdown fences from Claude response
    const mockCreate = vi.fn().mockResolvedValue({
      content: [{
        type: 'text',
        text: '```json\n{"passed":true,"cards":[]}\n```',
      }],
    });

    vi.doMock('@anthropic-ai/sdk', () => {
      return {
        default: class Anthropic {
          messages = {
            create: mockCreate,
          };
        },
      };
    });

    const { evaluatePhase } = await import('../services/evaluate-service');

    mockQuery.mockResolvedValueOnce({
      rows: [{
        id: 'capa-1',
        customers_affected: 10,
        duration_start: '2026-01-01',
        duration_end: '2026-01-02',
        monetary_impact: 50000,
        sla_breaches: true,
        other_impact: 'none',
        summary: 'Test summary',
      }],
      rowCount: 1,
    } as any);

    mockQuery.mockResolvedValueOnce({
      rows: [],
      rowCount: 1,
    } as any);

    const result = await evaluatePhase('capa-1', 'FACTS_IMPACT');

    expect(result.passed).toBe(true);
    expect(result.cards).toHaveLength(0);

    vi.doUnmock('@anthropic-ai/sdk');
  });

  it('generates UUIDs for cards missing IDs', async () => {
    const mockCreate = vi.fn().mockResolvedValue({
      content: [{
        type: 'text',
        text: '{"passed":false,"cards":[{"type":"issue","field":"title","message":"Still empty"}]}',
      }],
    });

    vi.doMock('@anthropic-ai/sdk', () => {
      return {
        default: class Anthropic {
          messages = {
            create: mockCreate,
          };
        },
      };
    });

    const { evaluatePhase } = await import('../services/evaluate-service');

    mockQuery.mockResolvedValueOnce({
      rows: [{
        id: 'capa-1',
        title: 'Test',
        department: 'QA',
        line_head_id: 'u1',
        incident_date: '2026-01-01',
        due_date: '2026-02-01',
      }],
      rowCount: 1,
    } as any);

    mockQuery.mockResolvedValueOnce({
      rows: [],
      rowCount: 1,
    } as any);

    const result = await evaluatePhase('capa-1', 'INITIATION');

    expect(result.cards[0].id).toBeDefined();
    expect(typeof result.cards[0].id).toBe('string');
    expect(result.cards[0].id.length).toBeGreaterThan(0);

    vi.doUnmock('@anthropic-ai/sdk');
  });

  it('returns parse error card when Claude response is invalid JSON', async () => {
    const mockCreate = vi.fn().mockResolvedValue({
      content: [{
        type: 'text',
        text: 'not valid json at all',
      }],
    });

    vi.doMock('@anthropic-ai/sdk', () => {
      return {
        default: class Anthropic {
          messages = {
            create: mockCreate,
          };
        },
      };
    });

    const { evaluatePhase } = await import('../services/evaluate-service');

    mockQuery.mockResolvedValueOnce({
      rows: [{
        id: 'capa-1',
        title: 'Test',
        department: 'QA',
        line_head_id: 'u1',
        incident_date: '2026-01-01',
        due_date: '2026-02-01',
      }],
      rowCount: 1,
    } as any);

    mockQuery.mockResolvedValueOnce({
      rows: [],
      rowCount: 1,
    } as any);

    const result = await evaluatePhase('capa-1', 'INITIATION');

    expect(result.passed).toBe(false);
    expect(result.cards).toHaveLength(1);
    expect(result.cards[0].message).toContain('Evaluation failed to parse');

    vi.doUnmock('@anthropic-ai/sdk');
  });

  it('persists passed state when evaluation passes', async () => {
    const mockCreate = vi.fn().mockResolvedValue({
      content: [{
        type: 'text',
        text: '{"passed":true,"cards":[]}',
      }],
    });

    vi.doMock('@anthropic-ai/sdk', () => {
      return {
        default: class Anthropic {
          messages = {
            create: mockCreate,
          };
        },
      };
    });

    const { evaluatePhase } = await import('../services/evaluate-service');

    mockQuery.mockResolvedValueOnce({
      rows: [{
        id: 'capa-1',
        title: 'Test',
        department: 'QA',
        line_head_id: 'u1',
        incident_date: '2026-01-01',
        due_date: '2026-02-01',
      }],
      rowCount: 1,
    } as any);

    mockQuery.mockResolvedValueOnce({
      rows: [],
      rowCount: 1,
    } as any);

    await evaluatePhase('capa-1', 'INITIATION');

    // Second query should be INSERT for capa_phase_states with passed=true
    const insertCall = mockQuery.mock.calls[1]!;
    expect(insertCall[0]).toContain('INSERT INTO capa_phase_states');
    expect(insertCall[1]![0]).toBe('capa-1');
    expect(insertCall[1]![1]).toBe('INITIATION');
    expect(insertCall[1]![2]).toBe(true);
    expect(insertCall[1]![3]).not.toBeNull(); // approved_at should be set

    vi.doUnmock('@anthropic-ai/sdk');
  });

  it('persists failed state when evaluation fails', async () => {
    const mockCreate = vi.fn().mockResolvedValue({
      content: [{
        type: 'text',
        text: '{"passed":false,"cards":[{"type":"issue","field":"title","message":"Title missing"}]}',
      }],
    });

    vi.doMock('@anthropic-ai/sdk', () => {
      return {
        default: class Anthropic {
          messages = {
            create: mockCreate,
          };
        },
      };
    });

    const { evaluatePhase } = await import('../services/evaluate-service');

    mockQuery.mockResolvedValueOnce({
      rows: [{
        id: 'capa-1',
        title: null,
        department: 'QA',
        line_head_id: 'u1',
        incident_date: '2026-01-01',
        due_date: '2026-02-01',
      }],
      rowCount: 1,
    } as any);

    mockQuery.mockResolvedValueOnce({
      rows: [],
      rowCount: 1,
    } as any);

    await evaluatePhase('capa-1', 'INITIATION');

    // Second query should be INSERT for capa_phase_states with passed=false
    const insertCall = mockQuery.mock.calls[1]!;
    expect(insertCall[0]).toContain('INSERT INTO capa_phase_states');
    expect(insertCall[1]![2]).toBe(false);
    expect(insertCall[1]![3]).toBeNull(); // approved_at should be null

    vi.doUnmock('@anthropic-ai/sdk');
  });
});

describe('getPhaseApproval', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it('returns true when phase is approved', async () => {
    const { getPhaseApproval } = await import('../services/evaluate-service');

    mockQuery.mockResolvedValueOnce({
      rows: [{ ai_approved: true }],
      rowCount: 1,
    } as any);

    const result = await getPhaseApproval('capa-1', 'INITIATION');

    expect(result).toBe(true);
    expect(mockQuery).toHaveBeenCalledWith(
      'SELECT ai_approved FROM capa_phase_states WHERE capa_id = $1 AND phase = $2',
      ['capa-1', 'INITIATION'],
    );
  });

  it('returns false when phase is not approved', async () => {
    const { getPhaseApproval } = await import('../services/evaluate-service');

    mockQuery.mockResolvedValueOnce({
      rows: [{ ai_approved: false }],
      rowCount: 1,
    } as any);

    const result = await getPhaseApproval('capa-1', 'INITIATION');

    expect(result).toBe(false);
  });

  it('returns false when no approval record exists', async () => {
    const { getPhaseApproval } = await import('../services/evaluate-service');

    mockQuery.mockResolvedValueOnce({
      rows: [],
      rowCount: 0,
    } as any);

    const result = await getPhaseApproval('capa-1', 'INITIATION');

    expect(result).toBe(false);
  });
});

describe('clearPhaseApproval', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it('clears approval by setting ai_approved to false', async () => {
    const { clearPhaseApproval } = await import('../services/evaluate-service');

    mockQuery.mockResolvedValueOnce({
      rows: [],
      rowCount: 1,
    } as any);

    await clearPhaseApproval('capa-1', 'INITIATION');

    expect(mockQuery).toHaveBeenCalledWith(
      'UPDATE capa_phase_states SET ai_approved = false, approved_at = null WHERE capa_id = $1 AND phase = $2',
      ['capa-1', 'INITIATION'],
    );
  });
});
