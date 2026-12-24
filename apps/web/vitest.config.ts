import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Signing and bundling tests pass 5 s on a loaded machine.
    testTimeout: 30_000,
    include: ['test/*.test.ts', 'test/e2e/**/*.test.ts'],
    exclude: [...configDefaults.exclude, 'test/compose/**'],
  },
});
