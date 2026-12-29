---
id: P5-90
title: Return the judgment of every held copy
phase: 5
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-24, P5-36, P5-88, P1b-45]
allowed_paths:
  - packages/sync-core/src/sync/apply-records.ts
  - packages/sync-core/src/sync/copy-judgments.ts
  - packages/sync-core/src/local/local-store.ts
  - packages/sync-core/src/local/memory-store.ts
  - packages/sync-core/src/sync/sqlite-mirror.ts
  - packages/sync-core/test/copy-judgments.test.ts
  - packages/sync-core/test/e2e/copy-judgments.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/copy-judgments.test.ts && test -s packages/sync-core/test/e2e/copy-judgments.test.ts
  - pnpm -F @moneta/sync-core exec vitest run --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 470
roadmap: []
claimed_by: codex
branch: task/P5-90-copy-judgments
attempts: 0
---

## Goal

The verifier returns what it decided about every signed copy it holds, so a view can be rebuilt without judging anything again.

## Context

- `AGENTS.md` — INVARIANTS #9, #27
- `docs/client-verification.md` § Record pipeline, `docs/crypto-spec.md` § Record format
- `tasks/P5-27-rebuild.md` on branch `task/P5-27-rebuild`: Questions and Decisions
- The Logs of P5-24 and P5-36

## Requirements

1. `ApplyResult` gains `judged`: for each record the verified copies that passed membership, ordering and deletion-target checks, with record, author, `inner`, `seq` and `updatedAt`, highest first. `changes` keeps its meaning.
2. With empty `entries` the result covers the whole mirror, unchanged winners included. It needs no network beyond `lookup.held`.
3. A copy that is refused, deferred, equivocating or not readable never appears as verified.
4. Evidence keeps the `updatedAt` display hint of a replaced copy, as an optional field, in both adapters. A mirror written before this change still opens, with the hint absent.
5. Rollback guards never go down. Move code out of `apply-records.ts` instead of growing it.

## Acceptance criteria

- [x] Version 1 readable and version 2 unreadable gives the same `judged` in both arrival orders
- [x] A tampered, a non-member and a deferred copy are absent
- [x] A second call with empty `entries` returns the same result and commits no change of a winner
- [x] The e2e test runs against the SQLite mirror and reopens it
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-90-copy-judgments.md` passes

## Out of scope

- Views, projection and the rebuild itself
- Existing tests and the frozen vectors

## Log

### 2026-12-26 — Claude Opus 5.6 — Planner

Prerequisite of P5-27 (decision B on stale copies).

### 2026-12-29 — Codex — Executor

- P5-27 B. Return readable copies in LWW order before settlement. Empty pages use held authors.
- Kept hints through evidence and deferral via memory cloning and SQLite v2 (absent on old rows).
- Reversed sort, offline fetch and lost evidence hint each failed tests. Restored. Full gate pending.

### 2026-12-29 — Claude Opus 5.6 — Review: APPROVE

Rejected, deferred, equivocating, revoked and unreadable copies never reach `judged`; the rollback guard code moved unchanged.
For P5-27: `judged` is independent of the guard, so it can hold a copy older than `versions` or a purged deletion served again.
The rebuild must compare with the committed winner and guard before it shows a copy. A winner whose key is missing is not in it.

`max_diff_lines` 450 -> 470 for the review entry.
