/**
 * Run the whole workspace in one pass: `npx vitest`.
 * `pnpm test` still goes through Turborepo for per-package caching, and
 * `pnpm -F @moneta/crypto test` works standalone thanks to each package's vitest.config.ts.
 */
export default ['packages/*'];
