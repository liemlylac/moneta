---
id: P5-38
title: Replace v1 stubs with the shared v2 sync entry point
phase: 5
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-19, P5-28, P5-93, P5-29, P5-30, P5-31, P5-36, P5-37, P5-72, P2b-09]
allowed_paths:
  - packages/sync-core/src/engine.ts
  - packages/sync-core/src/conflict.ts
  - packages/sync-core/src/index.ts
  - packages/sync-core/vitest.config.ts
  - packages/sync-core/test/sync-api.test.ts
  - packages/sync-core/test/e2e/sync-api.test.ts
  - packages/sync-core/test/screen-api.test.ts
allow_protected:
  - packages/sync-core/test/screen-api.test.ts
verify:
  - test -s packages/sync-core/test/sync-api.test.ts && test -s packages/sync-core/test/e2e/sync-api.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/sync-api.test.ts test/e2e/sync-api.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 480
roadmap:
  - records_enc / tx as v1, plus the record pipeline of docs/client-verification.md, states, records_rejected, warnings W2–W6, W9, W12 as structured events
  - Highest-version-per-record table (rollback guard), keyring state
claimed_by:
branch:
attempts: 0
---

## Goal

Replace v1 stubs with the shared v2 sync entry point.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § Client storage
- `docs/sync-protocol.md` § Cursor, Pull and Record entries
- `docs/client-verification.md` § Record pipeline
- `docs/crypto-spec.md` § Integrity against a withholding server
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-19`, `P5-28`, `P5-29`, `P5-30`, `P5-31`, `P5-36`, `P5-37`, `P5-72`, `P2b-09` before starting.

## Requirements

1. Replace engine.ts and conflict.ts stubs with a createSyncClient facade and v2 ordering export.
2. Expose pullLoop, rebuildDerived, maintenance, enqueue, checkpoint, directory and warning operations, storage factories, ports and presentation helpers through src/index.ts.
3. Use injected transport and stores.
4. Keep the push scheduler and snapshot calculation independently composable.
5. Exercise the root only.
6. Expose the reusable adapter conformance cases without importing Node drivers or Vitest into production. Preserve P5-72 exports and remove passWithNoTests from the sync configuration.
7. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
8. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
9. Tick only the listed ROADMAP items once all their software criteria pass. Leave other boxes unchanged.
10. Use signed negative controls through the public facade for each warning. Include a refused push result through P5-31, independent of background retry policy.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Public imports verify a signed pull, local edit, restart, rebuild and rollback rejection.
- [ ] No unimplemented exports or v1 fields.
- [ ] Show structured W2–W6, W9 and W12 from actual failures in the integration tests.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-38-sync-api.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Owns the listed ROADMAP completion check after the component tickets land.

### 2026-12-23 — Orchestrator (from the P5-72 review)

`test/screen-api.test.ts` pins the exact export and module lists of the root, so this ticket may edit it: extend the
lists only, and keep the check that no driver, session or platform module is loaded by the presentation exports.
