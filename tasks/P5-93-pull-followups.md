---
id: P5-93
title: Compute maintenance pins and test the deferred keyring order with real pulls
phase: 5
status: in-progress
size: S
risk: high
tier: A
human_review: required
depends_on: [P5-25, P5-28]
allowed_paths:
  - packages/sync-core/src/sync/pinned-records.ts
  - packages/sync-core/test/pinned-records.test.ts
  - packages/sync-core/test/e2e/pinned-records.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/pinned-records.test.ts && test -s packages/sync-core/test/e2e/pinned-records.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/pinned-records.test.ts test/e2e/pinned-records.test.ts --passWithNoTests=false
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
2. Test EC-346 with `pullLoop`: a genuine keyring version 1 is deferred, a member deletes its id, then version 1 is accepted. Both
   arrival orders end in the same state. If they do not, set `blocked` and describe the difference.
3. Keep exports internal to sync-core.

## Acceptance criteria

- [ ] A tombstone named by a live snapshot survives maintenance, and is reclaimed once no live snapshot names it
- [ ] A withdrawal that replay still needs survives; an unpublished replay deletes nothing
- [ ] EC-346 in both orders through real pulls
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-93-pull-followups.md` passes

## Out of scope

- Changes to `maintenance.ts`, `pull.ts` and `apply-records.ts`; the scheduler that calls maintenance (P5-38).

## Open questions

_None._

## Log

### 2026-12-29 — Claude Opus 5.6 — Planner

Split from P5-28 after its review, to keep that ticket to the pull loop.
