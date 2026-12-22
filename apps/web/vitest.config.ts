import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/*.test.ts', 'test/e2e/**/*.test.ts'],
    exclude: [...configDefaults.exclude, 'test/compose/**'],
  },
});
