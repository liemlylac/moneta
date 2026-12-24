---
id: P5-36
title: Persist signed evidence and queue state through SQLite
phase: 5
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-01, P5-14, P5-15, P5-19, P5-86]
allowed_paths:
  - packages/sync-core/src/local/mirror-ddl.ts
  - packages/sync-core/src/local/mirror-ddl.test.ts
  - packages/sync-core/src/sync/sqlite-mirror.ts
  - packages/sync-core/test/support/node-sqlite.ts
  - packages/sync-core/test/sqlite-mirror.test.ts
  - packages/sync-core/test/e2e/sqlite-mirror.test.ts
allow_protected:
  - packages/sync-core/src/local/mirror-ddl.test.ts
verify:
  - test -s packages/sync-core/test/sqlite-mirror.test.ts && test -s packages/sync-core/test/e2e/sqlite-mirror.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/sqlite-mirror.test.ts test/e2e/sqlite-mirror.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 1350
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P5-36-sqlite-mirror
attempts: 1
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

- [x] Run the memory conformance suite against a temporary SQLite file, close and reopen mid-queue, fail a partial page and race two handles.
- [x] Inspect columns and file for plaintext sentinels.
- [x] The P5-86 conformance suite passes on a file database, including reopen after a full resync clear and an empty store after `wipe`.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-36-sqlite-mirror.md` passes.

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

### 2026-12-23 — Claude Sonnet 5.6 — Executor

Built `sync/sqlite-mirror.ts` (`SqlExecutor`, `migrateMirror`, `SqliteLocalStore`,
`SqliteTrustStore`), `test/support/node-sqlite.ts`, unit and e2e tests, against the port on
`develop`. Gate: everything passes except the P5-19 dependency and the diff size. Blocked on Q1.

Comparison (from prior knowledge, projects not re-fetched): matrix-rust-sdk `matrix-sdk-sqlite`
(Apache-2.0, hand-written SQL with its own migrations behind store traits) is the closest shape;
WatermelonDB (MIT) and RxDB (Apache-2.0 core) own the schema, sync and plaintext models, which
INVARIANT #9 rules out. Chosen: hand-written SQL behind a two-method port, no new dependency.

Readings, for the reviewer:

- `SqlExecutor.transaction` takes a synchronous body, so no transaction spans an `await`.
- `wipeUser` empties every table but the server pins, mirror and queue included.
- `transact` still loads the whole space (the port hands out a whole `SpaceData`), but writes only
  changed rows: by key for maps, from the first differing row for lists.
- Trust values are validated through a throwaway `MemoryTrustStore`, so the rules exist once.
  `updateObligation` is a compare-and-swap: `change` may run again after a concurrent update.
- Duplicate `badges` entries are stored once.

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Q1, small: (A). No data is released, so the table is edited in place and `MIRROR_DDL_V1` stays the one true
definition. Premises checked: `trust_revocations` has no `umk_pub` and its key is `(user_id, server_name,
signature)` (`mirror-ddl.ts:95-99`); P5-19 keys an entry by body, signature and `umkPub`
(`trust-store.ts:156-162` on its branch). Rejected (B): it leaves a wrong table definition in the DDL. Change
only what `umk_pub` needs in the DDL test. Revisit if: P5-19 merges with another contract.

Also check in the next round: `INSERT OR REPLACE` gives an updated obligation a new rowid, so
`obligations()` may change order against the memory store, and `addEvidence` must never replace a held copy.

### 2026-12-23 — Orchestrator (from the P5-19 reviews)

P5-19 is merged: a stored revocation now has the UMK it was admitted under, and contact record copies are evidence too.
The stored trust rows carry a version marker.

### 2026-12-23 — Claude Sonnet 5.6 — Executor (Q1 applied; blocked on diff size)

Done as decided: `umk_pub` in `trust_revocations` and its key, the merged port, upsert (a changed row keeps its
place), add-only writes that tolerate key conflicts only. Gate: all checks pass, only the diff size fails.
19 mutations, all caught.

Readings:

- Version marker: `row_version` (1) on every `trust_*` table, added by `migrateMirror`, so the DDL test changes
  only for `umk_pub`. A read of any other version throws; a confirmed `replaceServerPin` resets it.
- A held evidence copy is kept, where the memory store would overwrite the same key (only unverified input differs).

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Q2, process only → (A): `max_diff_lines` 1350, no code change. Rejected: a separate trust-store ticket, because both ports
share the executor, the migration and the wipes. Revisit if: never expected.

### 2026-12-24 — Claude Sonnet 5.6, confirmed by the orchestrator — Reviewer: APPROVE (f070ba5)

Stand-in for Codex, same vendor, allowed by the human for now. Reviewed at 6b9bbe1, then merged with develop. 1,600 random transactions gave the same state as the memory store; 28 of 31 mutations caught, the rest cannot be observed or are EC-339. Follow-ups: EC-334 to EC-339.
