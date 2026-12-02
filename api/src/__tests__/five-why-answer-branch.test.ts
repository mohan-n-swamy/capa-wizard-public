import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../db/pool');

import { query } from '../db/pool';

describe('answerWhy - branch-aware auto-creation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('skips auto-creating next entry when branches exist', async () => {
    const mockQuery = query as unknown as ReturnType<typeof vi.fn>;

    mockQuery
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', chain_id: 'chain-1', sequence: 3 }],
      })
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', chain_id: 'chain-1', sequence: 3, answer: 'breakdown', depth_assessment: 'OPERATIONAL' }],
      })
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-branch-1' }],
      });

    const { answerWhy } = await import('../services/five-why-service');
    const result = await answerWhy('chain-1', 'entry-1', 'This was due to process breakdown');

    expect(result.answer).toBe('breakdown');
    expect(mockQuery).toHaveBeenCalledTimes(3);
  });

  it('does not auto-create when depth is SYSTEMIC', async () => {
    vi.clearAllMocks();
    const mockQuery = query as unknown as ReturnType<typeof vi.fn>;

    mockQuery
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', chain_id: 'chain-1', sequence: 3 }],
      })
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', chain_id: 'chain-1', sequence: 3, answer: 'policy', depth_assessment: 'SYSTEMIC' }],
      })
      .mockResolvedValueOnce({
        rows: [],
      });

    const { answerWhy } = await import('../services/five-why-service');
    const result = await answerWhy('chain-1', 'entry-1', 'This was due to organizational policy');

    expect(result.depth_assessment).toBe('SYSTEMIC');
    expect(mockQuery).toHaveBeenCalledTimes(3);
  });

  it('does not auto-create when sequence >= 5', async () => {
    vi.clearAllMocks();
    const mockQuery = query as unknown as ReturnType<typeof vi.fn>;

    mockQuery
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', chain_id: 'chain-1', sequence: 5 }],
      })
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', chain_id: 'chain-1', sequence: 5, answer: 'final', depth_assessment: 'OPERATIONAL' }],
      })
      .mockResolvedValueOnce({
        rows: [],
      });

    const { answerWhy } = await import('../services/five-why-service');
    const result = await answerWhy('chain-1', 'entry-1', 'Final answer');

    expect(result).toBeDefined();
    expect(mockQuery).toHaveBeenCalledTimes(3);
  });

  it('auto-creates next entry when no branches and conditions allow', async () => {
    vi.clearAllMocks();
    const mockQuery = query as unknown as ReturnType<typeof vi.fn>;

    mockQuery
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', chain_id: 'chain-1', sequence: 2 }],
      })
      .mockResolvedValueOnce({
        rows: [{ id: 'entry-1', chain_id: 'chain-1', sequence: 2, answer: 'equipment failed', depth_assessment: 'OPERATIONAL' }],
      })
      .mockResolvedValueOnce({
        rows: [],
      })
      .mockResolvedValueOnce({
        rows: [],
      });

    const { answerWhy } = await import('../services/five-why-service');
    const result = await answerWhy('chain-1', 'entry-1', 'Equipment failed due to maintenance');

    expect(result.answer).toBe('equipment failed');
    expect(mockQuery).toHaveBeenCalledTimes(4);
    expect(mockQuery.mock.calls[3][0]).toContain('INSERT INTO why_entries');
  });
});
