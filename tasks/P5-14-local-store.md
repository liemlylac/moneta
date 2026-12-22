---
id: P5-14
title: Define atomic per-space storage and a memory reference adapter
phase: 5
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: []
allowed_paths:
  - packages/sync-core/src/local/local-store.ts
  - packages/sync-core/src/local/memory-store.ts
  - packages/sync-core/src/local/conformance.ts
  - packages/sync-core/src/local/local-store.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/src/local/local-store.test.ts
  - pnpm -F @moneta/sync-core exec vitest run --root src local/local-store.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 600
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-14-local-store
attempts: 1
---

## Goal

Define atomic per-space storage and a memory reference adapter.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § Client storage
- `docs/crypto-spec.md` § Integrity against a withholding server
- `docs/client-verification.md` § Record pipeline
- `packages/sync-core/tsconfig.json`, `packages/sync-core/vitest.config.ts` and `packages/crypto/src/index.ts`

## Requirements

1. Provide LocalStore.read and transact(spaceId, callback) with a typed SpaceData snapshot, cursor and local sync time, encrypted winners, signed evidence including stubs and prior verified copies, record_versions, rejection metadata, applied head references, device counters and a pending queue of signed copies.
2. Use byte types from @moneta/crypto and distinguish null seq from stored rows.
3. Keep keys, plaintext, and derived state outside the durable port.
4. Supply a reusable conformance suite and serialized copy-on-write memory adapter.
5. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
6. Specify a revision or equivalent compare-and-swap check to guard asynchronous verification and signing outside short database transactions. Provide committed change notifications so a projection can detect drift after a crash.

### npm dependencies

Use `@moneta/crypto`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Test rollback on callback failure, concurrent increments, mutation of returned byte arrays, duplicate record IDs across spaces, multiple queued versions, and no cursor without committed evidence.
- [x] Missing malformed IDs are representable without inventing trusted IDs.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] No cross-module flow changes. Verify the isolated contract in the focused suite.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-14-local-store.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

The focused command runs with src as Vitest root while the original package config collects only test/. P5-01 adds normal discovery. Work on typed internal inputs only. Leave the v1 stubs and package entry point untouched.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Added `LocalStore`, `checkCommit`, `MemoryLocalStore`, `localStoreConformance`. Readings:

- `transact` takes a synchronous callback, so no database transaction spans crypto; verify and sign
  outside and pass `expectedRevision`. Every commit adds 1 to `revision`, a no-op one included.
- `checkCommit` refuses foreign-space copies and a removed or lowered version guard, `dev_seq`
  counter or applied head. The author tie-break of a guard is left to the pipeline: a superseded
  winner must stay replaceable.
- A listener runs in its own microtask: its error is uncaught, never reported as a failed commit.
- Receipt, retry, redo and `badges` fields serve P5-25/31/33/36, which may not edit these types.

### 2026-12-22 — Claude Opus 5.6 — Planner (after review of 6fbdbac; small decisions)

CHANGES REQUESTED: findings 1-7 accepted. Decided alone, no stored data depends on them yet:

- `max_diff_lines: 600`: the missing cases are what the conformance suite is for.
- Copies that P5-24 holds back (requirements 5 and 11 there) get their own field,
  `deferred: { record, seq, receivedAt }[]`, not a place inside `evidence`: the cursor moves past them,
  so they must be stored, and they are neither verified winners nor evidence.
- No wipe on this port: logout deletes the whole database (P5-40).

### 2026-12-22 — Claude Sonnet 5.6 — Executor (review fixes)

Findings 1-7 fixed, `deferred` added. Each named mutation fails a test. Also validated: the version
of a new applied head (finding 4 would otherwise let `NaN` block every later commit).
Not checked, unchanged: the `seq` of an evidence entry and queue numbers.
