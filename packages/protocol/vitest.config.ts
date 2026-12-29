import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Rendering the specs passes 5 s on a loaded machine.
    testTimeout: 30_000,
    include: ['test/**/*.test.ts'],
  },
});
