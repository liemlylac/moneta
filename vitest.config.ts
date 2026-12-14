import { defineConfig } from 'vitest/config';

// Run the whole workspace in one pass with `npx vitest`. `pnpm test` still goes through Turborepo
// for per-package caching; each package's own vitest.config.ts makes it runnable standalone.
export default defineConfig({
  test: {
    projects: ['packages/*'],
  },
});
