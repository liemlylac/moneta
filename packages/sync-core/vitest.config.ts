import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Signing and bundling tests pass 5 s on a loaded machine.
    testTimeout: 30_000,
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    // No tests yet; drop this with the first suite.
    passWithNoTests: true,
  },
});
