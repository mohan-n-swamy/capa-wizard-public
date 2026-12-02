import { describe, it, expect } from 'vitest';
import { DEFAULT_CATEGORIES } from '../services/fishbone-service';

describe('DEFAULT_CATEGORIES — services/ops terminology', () => {
  it('uses services/ops labels, not manufacturing 6M labels', () => {
    const names = DEFAULT_CATEGORIES.map((c) => c.name);
    expect(names).toContain('People');
    expect(names).toContain('Equipment / Product / Systems');
    expect(names).toContain('Process / Method');
    expect(names).toContain('Materials / Inputs');
    expect(names).toContain('Measurement & Monitoring');
    expect(names).toContain('Policy & Governance');

    expect(names).not.toContain('Manpower');
    expect(names).not.toContain('Machine');
    expect(names).not.toContain('Equipment');       // old short name
    expect(names).not.toContain('Process');          // old short name
    expect(names).not.toContain('Materials');        // old short name
    expect(names).not.toContain('Measurement');      // old short name
    expect(names).not.toContain('Environment');
    expect(names).not.toContain('Mother Nature');
  });

  it('uses services/ops standard_6m codes', () => {
    const codes = DEFAULT_CATEGORIES.map((c) => c.standard_6m);
    expect(codes).toContain('PEOPLE');
    expect(codes).toContain('EQUIPMENT');
    expect(codes).toContain('PROCESS');
    expect(codes).toContain('MATERIALS');
    expect(codes).toContain('MEASUREMENT');
    expect(codes).toContain('POLICY');

    expect(codes).not.toContain('MAN');
    expect(codes).not.toContain('MACHINE');
    expect(codes).not.toContain('METHOD');
    expect(codes).not.toContain('MATERIAL');
    expect(codes).not.toContain('ENVIRONMENT');
  });
});
