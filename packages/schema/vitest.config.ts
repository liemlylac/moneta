import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // No tests yet — Phase 2 adds them.
    passWithNoTests: true,
  },
});
