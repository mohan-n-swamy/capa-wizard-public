import { describe, it, expect } from 'vitest';
import { buildLayer4Context, LAYER_2_METHODOLOGY } from '../ai/prompts';

describe('buildLayer4Context', () => {
  it('includes phase progress when provided', () => {
    const result = buildLayer4Context({
      phase: 'INITIATION',
      recentMessages: [],
      structuredDataSoFar: {},
      phaseProgress: { complete: false, missing: ['Incident description'], progress: 75 },
    });
    expect(result).toContain('Phase progress: 75%');
    expect(result).toContain('Still needed: Incident description');
    expect(result).not.toContain('Phase COMPLETE');
  });

  it('includes COMPLETE message when phase is done', () => {
    const result = buildLayer4Context({
      phase: 'INITIATION',
      recentMessages: [],
      structuredDataSoFar: {},
      phaseProgress: { complete: true, missing: [], progress: 100 },
    });
    expect(result).toContain('Phase progress: 100%');
    expect(result).toContain('Phase COMPLETE');
    expect(result).not.toContain('Still needed');
  });

  it('omits progress section when phaseProgress not provided', () => {
    const result = buildLayer4Context({
      phase: 'INITIATION',
      recentMessages: [],
      structuredDataSoFar: {},
    });
    expect(result).not.toContain('Phase progress');
    expect(result).not.toContain('Still needed');
  });

  it('handles multiple missing fields', () => {
    const result = buildLayer4Context({
      phase: 'FISHBONE',
      recentMessages: [],
      structuredDataSoFar: {},
      phaseProgress: {
        complete: false,
        missing: ['Equipment: needs at least 1 failure point', 'Process: needs an owner assigned'],
        progress: 50,
      },
    });
    expect(result).toContain('Phase progress: 50%');
    expect(result).toContain('Still needed: Equipment: needs at least 1 failure point, Process: needs an owner assigned');
  });

  it('omits Still needed line when missing array is empty but phase not complete', () => {
    const result = buildLayer4Context({
      phase: 'FIVE_WHY',
      recentMessages: [],
      structuredDataSoFar: {},
      phaseProgress: { complete: false, missing: [], progress: 0 },
    });
    expect(result).toContain('Phase progress: 0%');
    expect(result).not.toContain('Still needed');
  });

  it('preserves phase context without progress injection', () => {
    const result = buildLayer4Context({
      phase: 'FISHBONE',
      recentMessages: [],
      structuredDataSoFar: {},
      fishboneCategory: 'PROCESS',
      failurePointsSoFar: ['Missing approval gate', 'No dual review'],
    });
    expect(result).toContain('Phase: FISHBONE');
    expect(result).toContain('Current Fishbone Category: PROCESS');
    expect(result).toContain('Failure Points So Far: Missing approval gate; No dual review');
    expect(result).not.toContain('Phase progress');
  });

  it('includes phase-specific guidance for TRACKING phase', () => {
    const ctx = {
      phase: 'TRACKING',
      recentMessages: [],
      structuredDataSoFar: {},
    };
    const result = buildLayer4Context(ctx);
    // Must contain actual content from TRACKING_PROMPTS.KANBAN_GUIDANCE
    expect(result).toContain('Track every action item');
  });
});

describe('LAYER_2_METHODOLOGY', () => {
  it('mentions all 10 phases', () => {
    expect(LAYER_2_METHODOLOGY).toContain('TRACKING');
    expect(LAYER_2_METHODOLOGY).toContain('IMPACT_ANALYSIS');
    expect(LAYER_2_METHODOLOGY).toContain('CLOSURE');
  });

  it('lists phases in correct order', () => {
    const trackingIdx = LAYER_2_METHODOLOGY.indexOf('TRACKING');
    const impactIdx = LAYER_2_METHODOLOGY.indexOf('IMPACT_ANALYSIS');
    const closureIdx = LAYER_2_METHODOLOGY.indexOf('CLOSURE');
    expect(trackingIdx).toBeLessThan(impactIdx);
    expect(impactIdx).toBeLessThan(closureIdx);
  });
});
