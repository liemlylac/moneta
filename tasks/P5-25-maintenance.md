---
id: P5-25
title: Age pending keys and purge eligible local evidence
phase: 5
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-12, P5-14, P5-20, P1b-36]
allowed_paths:
  - packages/sync-core/src/sync/maintenance.ts
  - packages/sync-core/test/maintenance.test.ts
  - packages/sync-core/test/e2e/maintenance.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/maintenance.test.ts && test -s packages/sync-core/test/e2e/maintenance.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/maintenance.test.ts test/e2e/maintenance.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Age pending keys and purge eligible local evidence.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § Conflicts and Deletion
- `docs/client-verification.md` § Record pipeline
- `docs/crypto-spec.md` § Integrity against a withholding server
- `docs/client-verification.md` § Warning catalogue
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-12`, `P5-14`, `P5-20` before starting.

## Requirements

1. Implement maintainSpace using injected local receipt and verification times.
2. W6 requires pending_key older than seven days and a later applied epoch.
3. Expire rejected metadata at 30 days.
4. In a background transaction only, reclaim 90-day signed tombstones and covered stubs without trusting deleted_at.
5. Preserve guards, active gaps, pinned replay evidence, badges, counters and unsent copies.
6. Return full-resync need for a stale cursor.
7. When the local cursor timestamp is over 90 days old trigger a full resync even if the server advertises a matching head.
8. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
9. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
10. Reclaim a stub or tombstone only when its `dev_seq` is at or below `purgeFloors` for its device; with no valid checkpoint nothing is reclaimed, whatever its age.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Clock tests straddle all three horizons.
- [ ] A forged hint never deletes a row.
- [ ] Test key arrival clearing W6, stale cursor, a retained stub badge and no resurrection after purge.
- [ ] An entry older than 90 days and above its floor (or with no checkpoint) survives; after reclaiming below the floor, replay and integrity over the remaining evidence report no gap.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-25-maintenance.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.

### 2026-12-22 — Claude — Planner (review round 1)

Finding 7: reclaim only below the floors.
