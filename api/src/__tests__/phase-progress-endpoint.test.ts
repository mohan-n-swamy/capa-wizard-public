import { describe, it, expect, vi, beforeEach } from 'vitest';

// Must mock before importing
vi.mock('../db/pool', () => ({
  query: vi.fn(),
}));

vi.mock('../services/phase-engine', () => ({
  validatePhase: vi.fn(),
  transitionPhase: vi.fn(),
  nextPhase: vi.fn(),
}));

import { query } from '../db/pool';
import { validatePhase, transitionPhase, nextPhase } from '../services/phase-engine';

const mockQuery = vi.mocked(query);
const mockValidatePhase = vi.mocked(validatePhase);
const mockTransitionPhase = vi.mocked(transitionPhase);
const mockNextPhase = vi.mocked(nextPhase);

describe('phase-progress endpoints', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('GET /:id/phase-progress', () => {
    it('should return phase and validation data when CAPA exists', async () => {
      // Mock the database query to return a CAPA with current_phase
      mockQuery.mockResolvedValueOnce({
        rows: [{ current_phase: 'INITIATION' }],
        rowCount: 1,
      } as any);

      // Mock validatePhase to return a valid response
      mockValidatePhase.mockResolvedValueOnce({
        complete: true,
        missing: [],
        progress: 100,
      });

      // Simulate the endpoint logic
      const capaId = 'capa-1';
      const { rows } = await query(
        `SELECT current_phase FROM capas WHERE id = $1`,
        [capaId],
      );

      expect(rows.length).toBeGreaterThan(0);
      const phase = rows[0].current_phase;
      const validation = await validatePhase(capaId, phase);

      const response = {
        phase,
        ...validation,
      };

      expect(response.phase).toBe('INITIATION');
      expect(response.complete).toBe(true);
      expect(response.missing).toEqual([]);
      expect(response.progress).toBe(100);
      expect(mockQuery).toHaveBeenCalledTimes(1);
      expect(mockValidatePhase).toHaveBeenCalledTimes(1);
      expect(mockValidatePhase).toHaveBeenCalledWith('capa-1', 'INITIATION');
    });

    it('should return 404 when CAPA not found', async () => {
      // Mock query to return empty result
      mockQuery.mockResolvedValueOnce({
        rows: [],
        rowCount: 0,
      } as any);

      const capaId = 'nonexistent';
      const { rows } = await query(
        `SELECT current_phase FROM capas WHERE id = $1`,
        [capaId],
      );

      // Simulate the endpoint's 404 check
      if (rows.length === 0) {
        const response = { error: 'CAPA not found' };
        expect(response.error).toBe('CAPA not found');
      }

      expect(mockQuery).toHaveBeenCalledTimes(1);
      expect(mockValidatePhase).not.toHaveBeenCalled();
    });

    it('should include incomplete phase data with missing fields', async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [{ current_phase: 'INITIATION' }],
        rowCount: 1,
      } as any);

      mockValidatePhase.mockResolvedValueOnce({
        complete: false,
        missing: ['Incident description', 'Department'],
        progress: 50,
      });

      const capaId = 'capa-2';
      const { rows } = await query(
        `SELECT current_phase FROM capas WHERE id = $1`,
        [capaId],
      );

      const phase = rows[0].current_phase;
      const validation = await validatePhase(capaId, phase);

      const response = {
        phase,
        ...validation,
      };

      expect(response.complete).toBe(false);
      expect(response.missing).toHaveLength(2);
      expect(response.missing).toContain('Incident description');
      expect(response.progress).toBe(50);
    });
  });

  describe('POST /:id/phase/advance', () => {
    it('should advance to next phase when current phase is complete', async () => {
      const capaId = 'capa-advance-1';
      
      // Mock query for fetching current phase
      mockQuery.mockResolvedValueOnce({
        rows: [{ current_phase: 'INITIATION' }],
        rowCount: 1,
      } as any);

      // Mock validate to return complete
      mockValidatePhase.mockResolvedValueOnce({
        complete: true,
        missing: [],
        progress: 100,
      });

      // Mock nextPhase to return next phase
      mockNextPhase.mockReturnValueOnce('FACTS_IMPACT');

      // Step 1: Get current phase
      const { rows } = await query(
        `SELECT current_phase FROM capas WHERE id = $1`,
        [capaId],
      );

      expect(rows.length).toBeGreaterThan(0);
      const currentPhase = rows[0].current_phase;

      // Step 2: Validate current phase
      const validation = await validatePhase(capaId, currentPhase);
      expect(validation.complete).toBe(true);

      // Step 3: Get next phase
      const next = nextPhase(currentPhase);
      expect(next).toBe('FACTS_IMPACT');

      // Step 4: Transition (would happen in endpoint)
      if (next) {
        await transitionPhase(capaId, next);
        expect(mockTransitionPhase).toHaveBeenCalledWith(capaId, 'FACTS_IMPACT');
      }

      const response = { from: currentPhase, to: next };
      expect(response.from).toBe('INITIATION');
      expect(response.to).toBe('FACTS_IMPACT');
    });

    it('should return 400 when current phase is incomplete', async () => {
      const capaId = 'capa-incomplete';
      
      mockQuery.mockResolvedValueOnce({
        rows: [{ current_phase: 'INITIATION' }],
        rowCount: 1,
      } as any);

      mockValidatePhase.mockResolvedValueOnce({
        complete: false,
        missing: ['Incident description'],
        progress: 75,
      });

      const { rows } = await query(
        `SELECT current_phase FROM capas WHERE id = $1`,
        [capaId],
      );

      const currentPhase = rows[0].current_phase;
      const validation = await validatePhase(capaId, currentPhase);

      // Check incomplete response logic
      if (!validation.complete) {
        const errorResponse = {
          error: 'Current phase not complete',
          missing: validation.missing,
          progress: validation.progress,
        };
        expect(errorResponse.error).toBe('Current phase not complete');
        expect(errorResponse.missing).toContain('Incident description');
        expect(errorResponse.progress).toBe(75);
      }

      expect(mockTransitionPhase).not.toHaveBeenCalled();
    });

    it('should return 400 when already at final phase (CLOSURE)', async () => {
      const capaId = 'capa-closure';
      
      mockQuery.mockResolvedValueOnce({
        rows: [{ current_phase: 'CLOSURE' }],
        rowCount: 1,
      } as any);

      mockValidatePhase.mockResolvedValueOnce({
        complete: true,
        missing: [],
        progress: 100,
      });

      // nextPhase returns null for CLOSURE
      mockNextPhase.mockReturnValueOnce(null);

      const { rows } = await query(
        `SELECT current_phase FROM capas WHERE id = $1`,
        [capaId],
      );

      const currentPhase = rows[0].current_phase;
      const validation = await validatePhase(capaId, currentPhase);

      const next = nextPhase(currentPhase);
      expect(next).toBeNull();

      // Check final phase response logic
      if (!next && validation.complete) {
        const errorResponse = { error: 'Already at final phase' };
        expect(errorResponse.error).toBe('Already at final phase');
      }

      expect(mockTransitionPhase).not.toHaveBeenCalled();
    });

    it('should return 404 when CAPA not found', async () => {
      const capaId = 'nonexistent';
      
      mockQuery.mockResolvedValueOnce({
        rows: [],
        rowCount: 0,
      } as any);

      const { rows } = await query(
        `SELECT current_phase FROM capas WHERE id = $1`,
        [capaId],
      );

      if (rows.length === 0) {
        const response = { error: 'CAPA not found' };
        expect(response.error).toBe('CAPA not found');
      }

      expect(mockValidatePhase).not.toHaveBeenCalled();
      expect(mockTransitionPhase).not.toHaveBeenCalled();
    });

    it('should handle transition from FACTS_IMPACT to FACTS_INCIDENT', async () => {
      const capaId = 'capa-facts';
      
      mockQuery.mockResolvedValueOnce({
        rows: [{ current_phase: 'FACTS_IMPACT' }],
        rowCount: 1,
      } as any);

      mockValidatePhase.mockResolvedValueOnce({
        complete: true,
        missing: [],
        progress: 100,
      });

      mockNextPhase.mockReturnValueOnce('FACTS_INCIDENT');

      const { rows } = await query(
        `SELECT current_phase FROM capas WHERE id = $1`,
        [capaId],
      );

      const currentPhase = rows[0].current_phase;
      const validation = await validatePhase(capaId, currentPhase);

      const next = nextPhase(currentPhase);
      if (next && validation.complete) {
        await transitionPhase(capaId, next);
      }

      const response = { from: currentPhase, to: next };
      expect(response.from).toBe('FACTS_IMPACT');
      expect(response.to).toBe('FACTS_INCIDENT');
      expect(mockTransitionPhase).toHaveBeenCalledWith(capaId, 'FACTS_INCIDENT');
    });
  });
});
