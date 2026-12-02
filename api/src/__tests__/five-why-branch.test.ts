import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../db/pool');

import { query } from '../db/pool';

describe('branchEntry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates branch entry with parent_entry_id set', async () => {
    const mockQuery = query as unknown as ReturnType<typeof vi.fn>;

    // Mock the SELECT to get the parent entry
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 'entry-1', chain_id: 'chain-1', sequence: 3, answer: 'Parent answer' }],
    });

    // Mock the INSERT to create the branch entry
    mockQuery.mockResolvedValueOnce({
      rows: [{ 
        id: 'entry-branch-1', 
        chain_id: 'chain-1', 
        parent_entry_id: 'entry-1',
        sequence: 4,
        question: 'Why sub-cause?',
        answer: 'Sub-cause answer',
        ai_generated: false,
        is_root_cause: false,
      }],
    });

    const { branchEntry } = await import('../services/five-why-service');
    const result = await branchEntry('chain-1', 'entry-1', 'Why sub-cause?', 'Sub-cause answer');

    expect(result).toBeDefined();
    expect(result.parent_entry_id).toBe('entry-1');
    expect(result.chain_id).toBe('chain-1');
    expect(result.sequence).toBe(4);

    // Verify the calls: SELECT parent, INSERT branch
    expect(mockQuery).toHaveBeenCalledTimes(2);
    expect(mockQuery.mock.calls[0][0]).toContain('SELECT * FROM why_entries');
    expect(mockQuery.mock.calls[0][1]).toEqual(['entry-1', 'chain-1']);
    expect(mockQuery.mock.calls[1][0]).toContain('INSERT INTO why_entries');
    expect(mockQuery.mock.calls[1][1]).toEqual(['chain-1', 'entry-1', 4, 'Why sub-cause?', 'Sub-cause answer']);
  });

  it('sets sequence to parent.sequence + 1', async () => {
    const mockQuery = query as unknown as ReturnType<typeof vi.fn>;

    // Mock the SELECT with parent sequence = 3
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 'parent-entry', chain_id: 'chain-1', sequence: 3 }],
    });

    // Mock the INSERT
    mockQuery.mockResolvedValueOnce({
      rows: [{ 
        id: 'branch-entry', 
        sequence: 4,
        parent_entry_id: 'parent-entry',
        chain_id: 'chain-1',
      }],
    });

    const { branchEntry } = await import('../services/five-why-service');
    const result = await branchEntry('chain-1', 'parent-entry', 'Why?', 'Because');

    expect(result.sequence).toBe(4);

    // Verify INSERT was called with sequence = 4
    expect(mockQuery.mock.calls[1][1][2]).toBe(4);
  });
});
