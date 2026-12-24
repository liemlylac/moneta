---
id: P5-36
title: Persist signed evidence and queue state through SQLite
phase: 5
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-01, P5-14, P5-15, P5-19, P5-86]
allowed_paths:
  - packages/sync-core/src/sync/sqlite-mirror.ts
  - packages/sync-core/test/support/node-sqlite.ts
  - packages/sync-core/test/sqlite-mirror.test.ts
  - packages/sync-core/test/e2e/sqlite-mirror.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/sqlite-mirror.test.ts && test -s packages/sync-core/test/e2e/sqlite-mirror.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/sqlite-mirror.test.ts test/e2e/sqlite-mirror.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 450
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Persist signed evidence and queue state through SQLite.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § Client storage
- `docs/crypto-spec.md` § Integrity against a withholding server
- `docs/sync-protocol.md` § The offline queue and Errors
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-01`, `P5-14`, `P5-15` before starting.

## Requirements

1. Define a parameterized SQLite executor port and implement SqliteLocalStore against the mirror DDL.
2. Add queue tables for immutable signed attempts, retry and redo metadata.
3. Preserve evidence, nullable seq and device counters with transaction isolation including racing writers.
4. Store no decrypted inner or key material.
5. Provide a test-only node:sqlite adapter.
6. Publish a reusable Node test executor locally, excluded from browser entry points.
7. Use Node’s built-in node:sqlite for tests only. Run under the workspace Node 22 CI version or a newer compatible runtime. No DB driver imports in domain code.
8. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
9. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
10. Implement `TrustStore` (P5-86) on the same executor. `wipeUser` keeps the server pins, `wipe` removes all; a resync removes nothing.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Run the memory conformance suite against a temporary SQLite file, close and reopen mid-queue, fail a partial page and race two handles.
- [ ] Inspect columns and file for plaintext sentinels.
- [ ] The P5-86 conformance suite passes on a file database, including reopen after a full resync clear and an empty store after `wipe`.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-36-sqlite-mirror.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.

### 2026-12-22 — Claude — Planner (review round 1)

Finding 3: SQLite adapter (desktop and mobile reuse it).

### 2026-12-22 — Claude — Planner (review round 2)

Finding 4: the two wipes.

### 2026-12-23 — Claude Opus 5.6 — Planner

Waits for P5-19, which adds the admitting UMK to `TrustStore.addRevocation`.

### 2026-12-23 — Orchestrator (from the P5-19 reviews)

P5-19 is merged: a stored revocation now has the UMK it was admitted under, and contact record copies are evidence too.
The stored trust rows carry a version marker.
