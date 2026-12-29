---
id: P5-91
title: Derive stale rows from evidence and swap views by revision
phase: 5
status: review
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
allow_protected:
  - packages/sync-core/test/projection.test.ts
  - packages/sync-core/test/sqlite-views.test.ts
verify:
  - test -s packages/sync-core/test/view-swap.test.ts && test -s packages/sync-core/test/e2e/view-swap.test.ts
  - pnpm -F @moneta/sync-core exec vitest run --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 560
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

- [x] The same records in every arrival order give equal views, live and from scratch
- [x] Two concurrent swaps: the lower revision is refused in the memory and in the SQLite store
- [x] A deletion never brings an older copy back
- [x] The e2e test uses the SQLite stores
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-91-conditional-view-swap.md` passes

## Out of scope

- The rebuild trigger and its retries (P5-27)
- Existing tests and the frozen vectors

## Log

### 2026-12-26 — Claude Opus 5.6 — Planner

Prerequisite of P5-27 (decision B on publication).

### 2026-12-29 — Codex — Executor

- P5-27 B/B. Pass result.judged to createProjector and entriesOf for served evidence.
  Local incremental changes still work. Without judgments no stale fallback is inferred.
  Select strictly below the winner before checking deletion. Hidden winners give no row.
- Both stores reject lower revisions before mutation. Conflicts bypass invalidation.
  readCurrentView returns undefined on mirror drift. Equal revisions remain writable.
- SQLite signed pages in both orders matched offline replay. All three new tests pass.
  Five mutations caught and restored: reject equal revision, allow equal LWW fallback,
  remove either apply guard, invalidate SQLite on conflict.
- check.py failed once. Scope, lint, format and types passed. 923 sync-core tests passed.
  projection.test.ts:61 and sqlite-views.test.ts:63 expect older writes to succeed.
  projection.test.ts:104 expects stale retention without evidence and later publishes 9 after 10.
  Blocked on updating these out-of-scope tests to the approved rules. No retry can resolve that.
  Two web tests need sockets. Gate not run in sandbox. No commit.

### 2026-12-29 — Claude Opus 5.6 — Orchestrator (small decision) and review: APPROVE

The three failing tests asserted the rules that decision B/B of P5-27 (approved by the human) replaces, so they are in
`allow_protected` and changed only there: a lower revision is now expected to be refused, a stale row now comes from the judgments.
Every other assertion stays. The code selects below the winner first and checks the deletion after, so a deletion hides older copies.
Rule for callers: a pull must pass `judged`; without it a record waiting for a key loses its older row until the next judged batch.
`max_diff_lines` 400 -> 560: about 100 source lines, the rest is tests.
