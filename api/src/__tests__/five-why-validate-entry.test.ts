import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../db/pool');

import { query } from '../db/pool';

describe('validateEntry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('confirms an entry without changing answer', async () => {
    const mockQuery = query as unknown as ReturnType<typeof vi.fn>;

    // Mock the SELECT to get the entry and find chain_id
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 'entry-1', chain_id: 'chain-1', answer: 'Original answer', sequence: 1 }],
    });

    // Mock the UPDATE chain validation_status call (no answer update for CONFIRMED)
    mockQuery.mockResolvedValueOnce({ rows: [] });

    // Mock the final SELECT to return the updated entry
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 'entry-1', chain_id: 'chain-1', answer: 'Original answer', sequence: 1 }],
    });

    const { validateEntry } = await import('../services/five-why-service');
    const result = await validateEntry('entry-1', 'CONFIRMED');

    expect(result).toBeDefined();
    expect(result.id).toBe('entry-1');
    expect(result.answer).toBe('Original answer');

    // Verify the calls: SELECT entry, UPDATE chain, SELECT entry again
    expect(mockQuery).toHaveBeenCalledTimes(3);
    expect(mockQuery.mock.calls[0][0]).toContain('SELECT * FROM why_entries');
    expect(mockQuery.mock.calls[1][0]).toContain('UPDATE five_why_chains');
    expect(mockQuery.mock.calls[1][1]).toEqual(['CONFIRMED', 'chain-1']);
  });

  it('edits an entry answer and marks EDITED', async () => {
    const mockQuery = query as unknown as ReturnType<typeof vi.fn>;

    // Mock the SELECT to get the entry and find chain_id
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 'entry-2', chain_id: 'chain-2', answer: 'Original answer', sequence: 2 }],
    });

    // Mock the UPDATE entry answer call
    mockQuery.mockResolvedValueOnce({ rows: [] });

    // Mock the UPDATE chain validation_status call
    mockQuery.mockResolvedValueOnce({ rows: [] });

    // Mock the final SELECT to return the updated entry
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 'entry-2', chain_id: 'chain-2', answer: 'New answer', sequence: 2 }],
    });

    const { validateEntry } = await import('../services/five-why-service');
    const result = await validateEntry('entry-2', 'EDITED', 'New answer');

    expect(result).toBeDefined();
    expect(result.id).toBe('entry-2');
    expect(result.answer).toBe('New answer');

    // Verify the calls: SELECT entry, UPDATE entry answer, UPDATE chain, SELECT entry again
    expect(mockQuery).toHaveBeenCalledTimes(4);
    expect(mockQuery.mock.calls[0][0]).toContain('SELECT * FROM why_entries');
    expect(mockQuery.mock.calls[1][0]).toContain('UPDATE why_entries');
    expect(mockQuery.mock.calls[1][1]).toEqual(['New answer', 'entry-2']);
    expect(mockQuery.mock.calls[2][0]).toContain('UPDATE five_why_chains');
    expect(mockQuery.mock.calls[2][1]).toEqual(['EDITED', 'chain-2']);
  });
});
