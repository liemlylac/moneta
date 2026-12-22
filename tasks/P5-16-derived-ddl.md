---
id: P5-16
title: Create disposable SQLite tables for verified views
phase: 5
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: []
allowed_paths:
  - packages/sync-core/src/local/derived-ddl.ts
  - packages/sync-core/src/local/derived-ddl.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/src/local/derived-ddl.test.ts
  - pnpm -F @moneta/sync-core exec vitest run --root src local/derived-ddl.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-16-derived-ddl
attempts: 0
---

## Goal

Create disposable SQLite tables for verified views.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § Client storage
- `docs/spaces.md` § Spaces and Chat
- `docs/spaces.md` § Wallet payloads and History visibility
- `packages/sync-core/tsconfig.json`, `packages/sync-core/vitest.config.ts` and `packages/crypto/src/index.ts`

## Requirements

1. Define separate in-memory SQLite DDL for tx, messages, verified members, config and balance inputs.
2. Scope keys by space and record, use the actual merchant and note columns for tx_fts, add message FTS and space/date indexes.
3. Keep integer columns strict and store no plaintext in the durable web schema.
4. Run with node:sqlite in memory.
5. Exercise FTS content synchronization against committed synthetic mirror fixtures only.
6. Use Node’s built-in node:sqlite for tests only. Run under the workspace Node 22 CI version or a newer compatible runtime. No DB driver imports in domain code.
7. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.

### npm dependencies

No additional runtime npm dependencies. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Exercise two spaces with the same ID, integral bounds, rejection of fractional amounts, FTS update and removal, and drop/recreate of one space without affecting another.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] No cross-module flow changes. Verify the isolated contract in the focused suite.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-16-derived-ddl.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

The focused command runs with src as Vitest root while the original package config collects only test/. P5-01 adds normal discovery. Work on typed internal inputs only. Leave the v1 stubs and package entry point untouched.
