import { vi } from 'vitest';

// Factory functions that create mock query implementations.
// Callers must use vi.mock() at the TOP of their test file (hoisted by vitest)
// with a path relative to THEIR location, then use these factories to configure behavior.
//
// Usage in test files:
//   vi.mock('../../db/pool', () => ({ query: vi.fn() }));
//   import { query } from '../../db/pool';
//   const mockQuery = vi.mocked(query);
//   // Then configure: mockQuery.mockResolvedValueOnce({ rows: [...], rowCount: 1 });

export function createQueryMock(rows: Record<string, unknown>[] = []) {
  return vi.fn().mockResolvedValue({ rows, rowCount: rows.length });
}

export function createQuerySequenceMock(responses: Array<{ rows: Record<string, unknown>[] }>) {
  const mock = vi.fn();
  responses.forEach((r) => {
    mock.mockResolvedValueOnce(r);
  });
  return mock;
}
