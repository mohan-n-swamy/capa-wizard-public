import { describe, it, expect } from 'vitest';
import {
  FISHBONE_SYSTEM_PROMPT,
  FISHBONE_GENERATION_PROMPT,
  FIVE_WHY_SYSTEM_PROMPT,
  FIVE_WHY_GENERATION_PROMPT,
  buildFishboneUserPrompt,
  buildFiveWhyUserPrompt,
  FishboneContext,
} from '../ai/generation-prompts';

describe('generation prompts', () => {
  describe('fishbone prompts', () => {
    it('fishbone system prompt is a non-empty string', () => {
      expect(typeof FISHBONE_SYSTEM_PROMPT).toBe('string');
      expect(FISHBONE_SYSTEM_PROMPT.length).toBeGreaterThan(10);
    });

    it('fishbone generation prompt contains all 6 context placeholders', () => {
      expect(FISHBONE_GENERATION_PROMPT).toContain('{incident_description}');
      expect(FISHBONE_GENERATION_PROMPT).toContain('{impact_data}');
      expect(FISHBONE_GENERATION_PROMPT).toContain('{detection_qa}');
      expect(FISHBONE_GENERATION_PROMPT).toContain('{diagnosis_qa}');
      expect(FISHBONE_GENERATION_PROMPT).toContain('{containment_qa}');
      expect(FISHBONE_GENERATION_PROMPT).toContain('{customer_rescue_qa}');
    });

    it('fishbone generation prompt contains json example', () => {
      expect(FISHBONE_GENERATION_PROMPT).toContain('"categories"');
      expect(FISHBONE_GENERATION_PROMPT).toContain('"failure_points"');
      expect(FISHBONE_GENERATION_PROMPT).toContain('"ai_question"');
    });

    it('buildFishboneUserPrompt replaces all 6 placeholders', () => {
      const context: FishboneContext = {
        incident_description: 'TEST_INCIDENT',
        impact_data: 'TEST_IMPACT',
        detection_qa: 'TEST_DETECTION',
        diagnosis_qa: 'TEST_DIAGNOSIS',
        containment_qa: 'TEST_CONTAINMENT',
        customer_rescue_qa: 'TEST_RESCUE',
      };
      const result = buildFishboneUserPrompt(context);
      
      expect(result).toContain('TEST_INCIDENT');
      expect(result).toContain('TEST_IMPACT');
      expect(result).toContain('TEST_DETECTION');
      expect(result).toContain('TEST_DIAGNOSIS');
      expect(result).toContain('TEST_CONTAINMENT');
      expect(result).toContain('TEST_RESCUE');
      
      expect(result).not.toContain('{incident_description}');
      expect(result).not.toContain('{impact_data}');
      expect(result).not.toContain('{detection_qa}');
      expect(result).not.toContain('{diagnosis_qa}');
      expect(result).not.toContain('{containment_qa}');
      expect(result).not.toContain('{customer_rescue_qa}');
    });

    it('buildFishboneUserPrompt with empty context still produces valid string', () => {
      const context: FishboneContext = {
        incident_description: '',
        impact_data: '',
        detection_qa: '',
        diagnosis_qa: '',
        containment_qa: '',
        customer_rescue_qa: '',
      };
      const result = buildFishboneUserPrompt(context);
      
      expect(typeof result).toBe('string');
      expect(result.length).toBeGreaterThan(0);
      expect(result).toContain('Generate failure points');
    });

    it('buildFishboneUserPrompt preserves json structure', () => {
      const context: FishboneContext = {
        incident_description: 'Test incident',
        impact_data: 'Test impact',
        detection_qa: 'Test detection',
        diagnosis_qa: 'Test diagnosis',
        containment_qa: 'Test containment',
        customer_rescue_qa: 'Test rescue',
      };
      const result = buildFishboneUserPrompt(context);
      
      expect(result).toContain('"categories"');
      expect(result).toContain('"failure_points"');
    });
  });

  describe('5-why prompts', () => {
    it('five_why system prompt is a non-empty string', () => {
      expect(typeof FIVE_WHY_SYSTEM_PROMPT).toBe('string');
      expect(FIVE_WHY_SYSTEM_PROMPT.length).toBeGreaterThan(10);
    });

    it('five_why generation prompt contains both placeholders', () => {
      expect(FIVE_WHY_GENERATION_PROMPT).toContain('{full_capa_context}');
      expect(FIVE_WHY_GENERATION_PROMPT).toContain('{red_failure_points_with_descriptions}');
    });

    it('five_why generation prompt contains json example', () => {
      expect(FIVE_WHY_GENERATION_PROMPT).toContain('"chains"');
      expect(FIVE_WHY_GENERATION_PROMPT).toContain('"levels"');
      expect(FIVE_WHY_GENERATION_PROMPT).toContain('"is_root_cause"');
      expect(FIVE_WHY_GENERATION_PROMPT).toContain('"suggested_action"');
    });

    it('five_why generation prompt contains rules', () => {
      expect(FIVE_WHY_GENERATION_PROMPT).toContain('RULES:');
      expect(FIVE_WHY_GENERATION_PROMPT).toContain('Minimum 3 levels');
      expect(FIVE_WHY_GENERATION_PROMPT).toContain('maximum 7 per chain');
    });

    it('buildFiveWhyUserPrompt replaces both placeholders', () => {
      const result = buildFiveWhyUserPrompt('MY_CONTEXT', 'MY_FAILURES');
      
      expect(result).toContain('MY_CONTEXT');
      expect(result).toContain('MY_FAILURES');
      expect(result).not.toContain('{full_capa_context}');
      expect(result).not.toContain('{red_failure_points_with_descriptions}');
    });

    it('buildFiveWhyUserPrompt with empty strings still produces valid string', () => {
      const result = buildFiveWhyUserPrompt('', '');
      
      expect(typeof result).toBe('string');
      expect(result.length).toBeGreaterThan(0);
      expect(result).toContain('For each failed control');
    });

    it('buildFiveWhyUserPrompt preserves json structure', () => {
      const result = buildFiveWhyUserPrompt('Test context', 'Test failures');
      
      expect(result).toContain('"chains"');
      expect(result).toContain('"levels"');
    });

    it('buildFiveWhyUserPrompt with multiline content', () => {
      const context = 'Line 1\nLine 2\nLine 3';
      const failedPoints = 'Point A\nPoint B';
      const result = buildFiveWhyUserPrompt(context, failedPoints);
      
      expect(result).toContain('Line 1');
      expect(result).toContain('Line 3');
      expect(result).toContain('Point A');
      expect(result).toContain('Point B');
    });
  });

  describe('prompt integration', () => {
    it('system prompts are distinct and non-empty', () => {
      expect(FISHBONE_SYSTEM_PROMPT).not.toBe(FIVE_WHY_SYSTEM_PROMPT);
      expect(FISHBONE_SYSTEM_PROMPT.length).toBeGreaterThan(0);
      expect(FIVE_WHY_SYSTEM_PROMPT.length).toBeGreaterThan(0);
    });

    it('generation prompts are distinct and non-empty', () => {
      expect(FISHBONE_GENERATION_PROMPT).not.toBe(FIVE_WHY_GENERATION_PROMPT);
      expect(FISHBONE_GENERATION_PROMPT.length).toBeGreaterThan(0);
      expect(FIVE_WHY_GENERATION_PROMPT.length).toBeGreaterThan(0);
    });

    it('fishbone context interface is exported', () => {
      const context: FishboneContext = {
        incident_description: 'test',
        impact_data: 'test',
        detection_qa: 'test',
        diagnosis_qa: 'test',
        containment_qa: 'test',
        customer_rescue_qa: 'test',
      };
      expect(context).toBeDefined();
    });
  });
});
