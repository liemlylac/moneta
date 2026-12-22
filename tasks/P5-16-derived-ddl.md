---
id: P5-16
title: Create disposable SQLite tables for verified views
phase: 5
status: review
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

- [x] Exercise two spaces with the same ID, integral bounds, rejection of fractional amounts, FTS update and removal, and drop/recreate of one space without affecting another.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] No cross-module flow changes. Verify the isolated contract in the focused suite.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-16-derived-ddl.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

The focused command runs with src as Vitest root while the original package config collects only test/. P5-01 adds normal discovery. Work on typed internal inputs only. Leave the v1 stubs and package entry point untouched.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

`DERIVED_DDL`, `DERIVED_TABLES` and `clearDerivedSpace`, not exported from `src/index.ts`. Readings:

- "Drop/recreate one space" = delete its rows in one savepoint; the tables are shared by all spaces.
- Keys are `(space_id, record_id)` (plus `currency` for balance inputs, user for members), not the
  example's `record_id` key. An explicit `id` carries FTS, since an implicit rowid may move.
- `tx` adds `merchant` (indexed by FTS) and `fx_rate_micro`. No attachments or mentions columns yet.
- "No plaintext in the durable web schema": this DDL is for the in-memory or SQLCipher database
  only; a module cannot enforce which one it is given. The PRAGMA is per connection.

For the apply ticket: upsert with `ON CONFLICT DO UPDATE`; insert only the reader's own opening
snapshot, and no adjustment for a reader who sees the edited records, or balances count twice.
