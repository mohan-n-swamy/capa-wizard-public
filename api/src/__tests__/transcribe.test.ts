import { describe, it, expect } from 'vitest';

describe('POST /transcribe', () => {
  it('exports an Express Router', async () => {
    const { default: router } = await import('../routes/transcribe');
    expect(router).toBeDefined();
    expect(typeof router).toBe('function');
  });
});
