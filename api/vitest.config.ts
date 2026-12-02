import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/__tests__/**/*.test.ts'],
    coverage: {
      include: ['src/services/**', 'src/routes/**', 'src/ai/**'],
    },
  },
});
