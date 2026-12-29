---
id: P5-93
title: Compute maintenance pins from verified data
phase: 5
status: review
size: S
risk: high
tier: A
human_review: required
depends_on: [P5-25, P5-28]
allowed_paths:
  - packages/sync-core/src/sync/pinned-records.ts
  - packages/sync-core/test/pinned-records.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/pinned-records.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/pinned-records.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by: codex
branch: task/P5-93-pull-followups
attempts: 0
---

## Goal

Maintenance never deletes a record that replay or a live opening snapshot still needs.

## Context

- `AGENTS.md` — INVARIANTS #9, #10, #27
- `docs/sync-protocol.md` § Client storage
- `docs/spaces.md` § Snapshot selection
- `packages/sync-core/src/sync/maintenance.ts` (`pinnedRecordIds`), `pull.ts`, `apply-records.ts`
- `tasks/EDGE-CASES.md` EC-328, EC-346; Logs of `P5-24`, `P5-25`, `P5-28`

## Requirements

1. Compute `pinnedRecordIds` for `maintainSpace` from verified data: the records replay still needs, and every record id in the
   `config` of a live opening snapshot. When the replay is not published, nothing may be deleted.
2. _Moved to P5-95 (EC-346)._
3. Keep exports internal to sync-core.

## Acceptance criteria

- [x] A tombstone named by a live snapshot survives maintenance, and is reclaimed once no live snapshot names it
- [x] A withdrawal that replay still needs survives; an unpublished replay deletes nothing
- [x] Every rule that pins a record is protected by a test
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-93-pull-followups.md` passes

## Out of scope

- Changes to `maintenance.ts`, `pull.ts` and `apply-records.ts`; the scheduler that calls maintenance (P5-38).

## Open questions

_None._

## Log

### 2026-12-29 — Claude Opus 5.6 — Planner

Split from P5-28 after its review, to keep that ticket to the pull loop.

### 2026-12-29 — Codex — Executor

Blocked on EC-346. Both real paginated pulls defer the signed epoch until the rest of its batch arrives.
Both apply the same epoch head and reject the member's deletion as bad_payload. With deletion first,
the temporary winner leaves its version-2 guard behind. When the batch completes, settle in
copy-judgments.ts treats the genuine version 1 as older and leaves no winner. Batch first retains
the author's version-1 winner and guard. The regression deliberately fails. Settlement is outside scope.

(A) Recompute a guard only when its exact temporary winner is rejudged and refused, preserving
independent rollback and purge guards (recommended, requires review of guard provenance).
(B) Defer deletions while their version-1 target is deferred, changing EC-346's interim behavior.

Added internal maintainVerifiedSpace. Supply all acceptOpeningSnapshot results and judgments from
the same revision. Keep keyring pins, non-applied evidence and withdrawals by copy hash. Skip the
entire transaction for pending or held replay, including rejection expiry. Scheduler remains P5-38.
Three maintenance tests, typecheck and scoped ESLint passed. Removing wallet meta, budgets,
withdrawal protection or the pending hold each failed a test. Restored all four. Gate not run.
Final skill check failed only on EC-346 (1,075 sync-core tests passed). Two web tests need sockets.

### 2026-12-29 — Claude Opus 5.6 — Review: APPROVE, scope split

The block is right. The same cause also loses user data (a stolen device's edit, then its revocation), so the guard fix and the
EC-346 test move to P5-95. This ticket keeps the pins.

Five of eleven deliberate faults survived (replay pins, judged keyring copies, refused winner, refused evidence, revision). I added
tests; all eleven are caught now. `pinned-records.ts` is unchanged. P5-38 passes `judged`, the replay and `live` of one revision.
