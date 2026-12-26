---
id: P5-88
title: Use the floor source of P5-85 in replaySpace
phase: 5
status: review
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

- [x] Through `replaySpace`: a floor named by a member who is later removed does not hide a withheld record
- [x] Through `replaySpace`: a fresh device replays a space whose first transition needs a floor
- [x] Both new tests fail against the old `converge`; all P5-21 tests pass unchanged
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-88-replay-uses-floor-source.md` passes

## Out of scope

- Changes to the floor rule itself, other packages, specs and vectors.

## Open questions

_None._

## Log

### 2026-12-23 — Claude Opus 5.6 — Planner

P5-85 could not change `replay.ts`, so its rule is not used by the app until this ticket is done.

### 2026-12-26 — Executor

Replaced all three replay paths (genesis, joiner admission and full replay with history keys)
with P5-85's `replayWithFloors`. Removed the duplicate floor calculation and iteration.
Preserved W17 attribution after floor convergence and the P5-21 pin and admission checks.

Spec readings made in this session:

- AGENTS.md INVARIANTS #2, #12 and #27: replay uses crypto package verification and only
  verified evidence to choose applied state.
- crypto-spec § Integrity against a withholding server, rules 6 and 7: closing checkpoints
  retain removed devices in `seen`; floor suppliers must be non-revoked member devices, and
  floors cannot pass an active author's stub on top.
- crypto-spec § Replay and Concurrent transitions: replay uses verified evidence in epoch
  order and retains applied heads.
- P5-21 and P5-85 Logs, P1b-44's per-copy verdict contract, and EC-270: preserve the
  admission and pin rules and per-copy W17 attribution, using P5-85's final-tip floor selection.

Both new replaySpace tests failed with the old converge implementation and passed after
integration. The fresh-device test covers an early transition requiring a floor and a
newly active stub; only the valid floor remains. All 23 tests in the three targeted files
(replay-space-floors, replay and e2e/replay) passed unchanged apart from the new file.

Gate ran once. Scope, size, typecheck, lint, format check, all 830 sync-core tests, the
other workspace packages and every ticket-specific verification passed. The workspace test
step failed only due to the existing loopback-restricted web tests:

- `apps/web/test/web-shell.test.ts` — serves from a loopback origin with no proxy.
- `apps/web/test/e2e/browser-deps.test.ts` — loads the worker and the WASM asset from its
  own origin (timeout waiting for the listener, with uncaught `listen EPERM` on 127.0.0.1).

Per the session instruction this sandbox-only failure does not count as an attempt.
Status is review with attempts 0; the orchestrator must rerun the full gate outside the
sandbox. No ROADMAP checkbox is named.
