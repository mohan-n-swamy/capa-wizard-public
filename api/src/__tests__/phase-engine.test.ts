import { describe, it, expect, vi, beforeEach } from 'vitest';

// Must mock before importing
vi.mock('../db/pool', () => ({
  query: vi.fn(),
}));

import { validatePhase, nextPhase, transitionPhase, impactSeverity } from '../services/phase-engine';
import { query } from '../db/pool';

const mockQuery = vi.mocked(query);

describe('phase-engine', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('nextPhase', () => {
    it('returns FACTS_IMPACT after INITIATION', () => {
      expect(nextPhase('INITIATION')).toBe('FACTS_IMPACT');
    });

    it('returns null after CLOSURE', () => {
      expect(nextPhase('CLOSURE')).toBeNull();
    });

    it('returns TRACKING after REVIEW', () => {
      expect(nextPhase('REVIEW')).toBe('TRACKING');
    });
  });

  describe('validatePhase - INITIATION', () => {
    it('returns complete when all fields present', async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [{ title: 'Test', incident_date: '2026-01-01', department: 'QA', line_head_id: 'u1' }],
        rowCount: 1,
      } as any);

      const result = await validatePhase('capa-1', 'INITIATION');
      expect(result.complete).toBe(true);
      expect(result.missing).toHaveLength(0);
      expect(result.progress).toBe(100);
      expect(mockQuery).toHaveBeenCalledTimes(1);
    });

    it('returns incomplete when title missing', async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [{ title: null, incident_date: '2026-01-01', department: 'QA', line_head_id: 'u1' }],
        rowCount: 1,
      } as any);

      const result = await validatePhase('capa-1', 'INITIATION');
      expect(result.complete).toBe(false);
      expect(result.missing).toContain('Incident description');
      expect(result.progress).toBe(75);
      expect(mockQuery).toHaveBeenCalledTimes(1);
    });
  });

  describe('validatePhase - IMPACT_ANALYSIS', () => {
    it('always returns complete (optional phase)', async () => {
      // IMPACT_ANALYSIS returns hardcoded result — no DB query needed
      const result = await validatePhase('capa-1', 'IMPACT_ANALYSIS');
      expect(result).toEqual({ complete: true, missing: [], progress: 100 });
    });
  });

  describe('transitionPhase', () => {
    it('calls UPDATE with target phase', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 } as any);
      await transitionPhase('capa-1', 'FACTS_IMPACT');
      expect(mockQuery).toHaveBeenCalledWith(
        'UPDATE capas SET current_phase = $1, updated_at = NOW() WHERE id = $2',
        ['FACTS_IMPACT', 'capa-1'],
      );
      expect(mockQuery).toHaveBeenCalledTimes(1);
    });
  });

  describe('validatePhase - FISHBONE', () => {
    it('returns complete when all failure points are resolved', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ total: '6', resolved: '6' }], rowCount: 1 } as any);
      const result = await validatePhase('capa-1', 'FISHBONE');
      expect(result.complete).toBe(true);
      expect(result.missing).toHaveLength(0);
    });

    it('returns incomplete when failure points remain unresolved', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ total: '6', resolved: '2' }], rowCount: 1 } as any);
      const result = await validatePhase('capa-1', 'FISHBONE');
      expect(result.complete).toBe(false);
      expect(result.missing.length).toBeGreaterThan(0);
    });

    it('returns incomplete when fishbone is not initialized', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);
      const result = await validatePhase('capa-1', 'FISHBONE');
      expect(result.complete).toBe(false);
    });
  });

  describe('impactSeverity', () => {
    it('returns high for >50 customers', () => {
      expect(impactSeverity(51, null, null)).toBe('high');
    });

    it('returns medium for exactly 50 customers (boundary)', () => {
      expect(impactSeverity(50, null, null)).toBe('medium');
    });

    it('returns medium for 11-50 customers', () => {
      expect(impactSeverity(25, null, null)).toBe('medium');
    });

    it('returns low for exactly 10 customers (boundary)', () => {
      expect(impactSeverity(10, null, null)).toBe('low');
    });

    it('returns low for <=10 customers', () => {
      expect(impactSeverity(5, null, null)).toBe('low');
    });

    it('returns low for zero customers', () => {
      expect(impactSeverity(0, null, null)).toBe('low');
    });

    it('returns high when duration exceeds threshold despite low customers', () => {
      expect(impactSeverity(5, 241, null)).toBe('high');
    });

    it('returns high when monetary impact exceeds threshold alone', () => {
      expect(impactSeverity(null, null, 100001)).toBe('high');
    });
  });
});
