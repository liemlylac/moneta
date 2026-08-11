import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The crypto core is pure functions: no DOM, no network, no I/O.
    // The node environment keeps the suite under 200ms, as ROADMAP Phase 1 requires.
    environment: 'node',
    include: ['test/**/*.test.ts'],
    passWithNoTests: true,
  },
});
