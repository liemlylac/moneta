---
id: P5-88
title: Use the floor source of P5-85 in replaySpace
phase: 5
status: in-progress
size: S
risk: high
tier: A
human_review: required
depends_on: [P5-85, P1b-44]
allowed_paths:
  - packages/sync-core/src/sync/replay.ts
  - packages/sync-core/src/sync/replay-floors.ts
  - packages/sync-core/test/replay-space-floors.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/replay-space-floors.test.ts
  - pnpm -F @moneta/sync-core exec vitest run --passWithNoTests=false
  - grep -q replayWithFloors packages/sync-core/src/sync/replay.ts
  - test "$(grep -c floorsFrom packages/sync-core/src/sync/replay.ts)" -eq 0
max_diff_lines: 300
roadmap: []
claimed_by: codex
branch: task/P5-88-replay-uses-floor-source
attempts: 0
---

## Goal

`replaySpace` takes its purge floors only from the rule P5-85 implements, so EC-270 no longer applies.

## Context

- `AGENTS.md` — INVARIANTS #2, #12, #27
- `docs/crypto-spec.md` § Integrity against a withholding server, rules 6 and 7; § Replay
- `packages/sync-core/src/sync/replay.ts` (`converge`, `floorsFrom`) and `replay-floors.ts`
- Logs of P5-21 and P5-85; EC-270 in `tasks/EDGE-CASES.md`

## Requirements

1. Replace every `converge(input, fn)` in `replay.ts` with `replayWithFloors(input, fn)`. Delete `converge`,
   `floorsFrom` and the input helpers that are then duplicated or unused.
2. The pinned-head and joiner rules of P5-21 stay as they are.

## Acceptance criteria

- [ ] Through `replaySpace`: a floor named by a member who is later removed does not hide a withheld record
- [ ] Through `replaySpace`: a fresh device replays a space whose first transition needs a floor
- [ ] Both new tests fail against the old `converge`; all P5-21 tests pass unchanged
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-88-replay-uses-floor-source.md` passes

## Out of scope

- Changes to the floor rule itself, other packages, specs and vectors.

## Open questions

_None._

## Log

### 2026-12-23 — Claude Opus 5.6 — Planner

P5-85 could not change `replay.ts`, so its rule is not used by the app until this ticket is done.
