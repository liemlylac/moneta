---
id: P5-25
title: Age pending keys and purge eligible local evidence
phase: 5
status: done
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
max_diff_lines: 1000
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P5-25-maintenance
attempts: 2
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

- [x] Clock tests straddle all three horizons.
- [x] A forged hint never deletes a row.
- [x] Test key arrival clearing W6, stale cursor, a retained stub badge and no resurrection after purge.
- [x] An entry older than 90 days and above its floor (or with no checkpoint) survives; after reclaiming below the floor, replay and integrity over the remaining evidence report no gap.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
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

### 2026-12-23 — claude-sonnet-5-6 — Executor

Added `maintainSpace` and `needsFullResync`. The caller passes the store revision, the local clock,
the `assessHeldSpace` result made over that revision, the verified tombstones (record hash, local
verification time, inner) and the record ids replay still needs. Status `blocked` only for the size.

Readings, all the conservative ones and changeable:

- Deletion age runs to `min(now, syncedAt)`, not to `now`; with a stale cursor or no sync nothing is
  deleted (rejected metadata included). W6 uses `now`: it deletes nothing. Horizons are strict (>).
- Residual clock risk, no local fix: if a sync is recorded while the clock is ahead, or items are
  stamped while it is behind, they can age early. Floors and signed tombstones still apply.
- A tombstone goes with all its copies, prior verified ones included, or not at all. Prior verified
  copies of a live record stay. No tombstone goes while any `dev_seq` gap or keyring head is missing,
  a removed user's gap included: its `seen` may be the only evidence.
- Kept whole: pinned, queued and deferred records. Kept: stubs above the newest applied epoch, copies
  of equivocating devices, a stub on top that the assessment did not badge, and any removal that
  would make a version inflated or put another stub on top.
- "Background transaction" is `maintainSpace` itself; scheduling it is the caller's job.

For later tickets and the reviewer:

- P5-24: with no held winner, only `wins` against `record_versions` may create one. An exact replay
  of a purged deletion is `equal`, and a lower author id at the same version still `wins`, as before.
- P5-28 / P5-38 must supply `pinnedRecordIds`: nothing computes it yet (withdrawals of refused
  keyring records are version-2 deletions).
- Floors are not stored. If the checkpoint that gave one stops counting (author removed or revoked),
  a reclaimed `dev_seq` shows as a gap, as on a fresh device.
- Mutations applied one at a time and restored: all killed but two equivalent ones (dropping
  `verifiedAt !== undefined` compares with `NaN`; the earlier `min(1)` on the hash was removed).

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Small, process only → A: `max_diff_lines` 1000. About 230 lines are code; the tests guard permanent deletion.
Clock jumps recorded at sync time are EC-285. Revisit if: the reviewer finds the diff too large.

### 2026-12-24 — Claude Opus 5.6 (orchestrator) — Reviewer: APPROVE (d234051)

Stand-in for Codex, same vendor, allowed by the human for now. Deletes nothing without a signed tombstone or a covered stub below a verified floor, and nothing while a gap, a stale cursor or an equivocating device is in play; the rollback guard outlives the row. Every keep case has a test. EC-328 is for the caller (P5-28).
