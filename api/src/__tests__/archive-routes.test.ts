import { describe, it, expect } from 'vitest';
import { canModifyArchive } from '../routes/capas';

describe('canModifyArchive', () => {
  it('allows author to archive own CAPA', () => {
    expect(canModifyArchive(
      { id: 'user-1', role: 'USER' },
      { author_id: 'user-1' },
    )).toBe(true);
  });

  it('allows ADMIN to archive any CAPA', () => {
    expect(canModifyArchive(
      { id: 'user-admin', role: 'ADMIN' },
      { author_id: 'user-other' },
    )).toBe(true);
  });

  it('allows MANAGER to archive any CAPA', () => {
    expect(canModifyArchive(
      { id: 'user-mgr', role: 'MANAGER' },
      { author_id: 'user-other' },
    )).toBe(true);
  });

  it('blocks non-author USER', () => {
    expect(canModifyArchive(
      { id: 'user-1', role: 'USER' },
      { author_id: 'user-other' },
    )).toBe(false);
  });

  it('blocks lowercase role strings (role values must be uppercase)', () => {
    expect(canModifyArchive(
      { id: 'user-1', role: 'admin' },
      { author_id: 'user-other' },
    )).toBe(false);
  });
});
