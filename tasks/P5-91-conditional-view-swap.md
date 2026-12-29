---
id: P5-91
title: Derive stale rows from evidence and swap views by revision
phase: 5
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-26, P5-37, P5-90]
allowed_paths:
  - packages/sync-core/src/sync/projection.ts
  - packages/sync-core/src/sync/sqlite-views.ts
  - packages/sync-core/test/view-swap.test.ts
  - packages/sync-core/test/e2e/view-swap.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/view-swap.test.ts && test -s packages/sync-core/test/e2e/view-swap.test.ts
  - pnpm -F @moneta/sync-core exec vitest run --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by: codex
branch: task/P5-91-conditional-view-swap
attempts: 0
---

## Goal

Live updates and a rebuild give the same view, and an older view never replaces a newer one.

## Context

- `AGENTS.md` — INVARIANTS #9, #17, #27
- `docs/crypto-spec.md` § Record format, `docs/spaces.md` § Snapshot selection and cutoff
- `tasks/P5-27-rebuild.md` on branch `task/P5-27-rebuild`: Questions and Decisions
- The Logs of P5-26, P5-37 and P5-90

## Requirements

1. One pure function builds the entries of a record from the committed winner and `judged` of P5-90. The projector and the later rebuild both use it.
2. While the winner is `newer_format` or `pending_key`, the highest verified copy below it is shown and marked as now. A verified deletion or a `hidden` winner gives no entry.
3. `replaceSpace` and `applyVerified` refuse, atomically in the store, an update whose revision is below the held one: `ViewError` with code `stale_revision`. The held view stays.
4. A reader can tell a view behind the mirror from a current one and treats it as "rebuild needed".
5. Another space is never touched. The `DerivedStore` method names and parameters stay.

## Acceptance criteria

- [ ] The same records in every arrival order give equal views, live and from scratch
- [ ] Two concurrent swaps: the lower revision is refused in the memory and in the SQLite store
- [ ] A deletion never brings an older copy back
- [ ] The e2e test uses the SQLite stores
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-91-conditional-view-swap.md` passes

## Out of scope

- The rebuild trigger and its retries (P5-27)
- Existing tests and the frozen vectors

## Log

### 2026-12-26 — Claude Opus 5.6 — Planner

Prerequisite of P5-27 (decision B on publication).
