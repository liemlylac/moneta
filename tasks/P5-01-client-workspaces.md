---
id: P5-01
title: Prepare offline web and CLI workspaces and sync tests
phase: 5
status: review
size: L
risk: low
tier: B
human_review: required
depends_on: []
allowed_paths:
  - apps/web/package.json
  - apps/web/tsconfig.json
  - apps/web/vitest.config.ts
  - apps/web/test/workspace.test.ts
  - apps/cli/package.json
  - apps/cli/tsconfig.json
  - apps/cli/vitest.config.ts
  - apps/cli/test/workspace.test.ts
  - packages/sync-core/package.json
  - packages/sync-core/tsconfig.json
  - packages/sync-core/vitest.config.ts
  - pnpm-lock.yaml
allow_protected: []
verify:
  - test -s apps/web/test/workspace.test.ts && test -s apps/cli/test/workspace.test.ts
  - pnpm install --offline --frozen-lockfile
  - pnpm -F @moneta/web exec vitest run test/workspace.test.ts --passWithNoTests=false
  - pnpm -F @moneta/cli exec vitest run test/workspace.test.ts --passWithNoTests=false
  - pnpm -F @moneta/web typecheck
  - pnpm -F @moneta/cli typecheck
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 340
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-01-client-workspaces
attempts: 0
---

## Goal

Prepare offline web and CLI workspaces and sync tests.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/architecture.md` § Components and Decision index
- `docs/sync-protocol.md` § Client storage
- `apps/demo/package.json`, `packages/sync-core/package.json` and `pnpm-lock.yaml`

## Requirements

1. Create private ESM @moneta/web and @moneta/cli with strict base tsconfigs including src and test (DOM for web), Vitest node suites and test/typecheck scripts.
2. Leave build and dev scripts to P5-42 and P5-59.
3. Add zod to sync-core, include test in tsc and both src and test suites in Vitest.
4. Use only locked versions and workspace links.
5. Regenerate the lock offline.
6. Each app gets a manifest test checking package identity and resolving the shared entry points without invoking stubs.
7. Limit normal Vitest discovery to `test/*.test.ts` and `test/e2e/**/*.test.ts` in each new app, excluding `test/compose`.
8. Declare the app dependencies below for each app. Keep the existing sync-core runtime dependencies and add only zod there. Keep the empty-test fallback until the first sync suite lands. Do not touch engine.ts, conflict.ts or index.ts.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`, `vite`. Use `workspace:*` for local packages, match existing locked versions and regenerate with `pnpm install --offline --no-frozen-lockfile`.

## Acceptance criteria

- [x] Both package filters execute a test, typecheck and resolve workspace imports.
- [x] Frozen offline install is reproducible.
- [x] Sync tests under both globs are discovered when present.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] No cross-module flow changes. Verify the isolated contract in the focused suite.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-01-client-workspaces.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Serialize lockfile updates with other workspace setup tickets, including P2b, P3 and P4. Regenerate offline on the merged base. Stop and report any cache miss.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Added `@moneta/web` and `@moneta/cli` (package, tsconfig, Vitest config, manifest test), and `zod`
plus both suite globs and `test` in tsc for sync-core. Lock regenerated offline with locked versions.
Gate passes on the first attempt. Discovery was checked with temporary files (then removed): sync-core
finds `src/` and `test/` suites; the apps find `test/*.test.ts` and `test/e2e/**`, not `test/compose`
or other subfolders. The manifest test fails when `private`, the include globs or a sync-core export
is broken.

Readings: the CLI tsconfig adds only `noEmit` to the base; `passWithNoTests` stays in sync-core only.
No `ROADMAP.md` box: the ticket's `roadmap` is empty.
