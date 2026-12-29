---
id: P5-95
title: Fall back to the accepted version when the winning copy is refused
phase: 5
status: in-progress
size: S
risk: high
tier: A
human_review: required
depends_on: [P5-24, P5-28, P5-90]
allowed_paths:
  - packages/sync-core/src/sync/copy-judgments.ts
  - packages/sync-core/src/sync/apply-records.ts
  - packages/sync-core/src/local/local-store.ts
  - packages/sync-core/src/local/local-store.test.ts
  - packages/sync-core/src/local/conformance.ts
  - packages/sync-core/test/refused-winner.test.ts
  - packages/sync-core/test/e2e/refused-winner.test.ts
allow_protected:
  - packages/sync-core/src/local/local-store.test.ts
verify:
  - test -s packages/sync-core/test/refused-winner.test.ts && test -s packages/sync-core/test/e2e/refused-winner.test.ts
  - pnpm -F @moneta/sync-core exec vitest run --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 450
roadmap: []
claimed_by: codex
branch: task/P5-95-refused-winner
attempts: 0
---

## Goal

A client that accepted a copy which is refused later ends with the same record as a client that syncs from scratch.

## Context

- `AGENTS.md` — INVARIANTS #9, #12, #27
- `docs/sync-protocol.md` § Conflicts; `docs/client-verification.md` steps 2 and 4; `docs/crypto-spec.md` § Device revocation
- `packages/sync-core/src/sync/copy-judgments.ts` (`settle`), `apply-records.ts`, `src/local/local-store.ts` (`checkCommit`)
- `tasks/EDGE-CASES.md` EC-346, EC-364; `tasks/QUESTIONS.md` P5-95; Logs of `P5-24`, `P5-90`, `P5-93`

## Requirements

1. When the held winner is the copy its guard names and this run refuses it (revoked device, or a keyring id borrowed by a member),
   the guard moves to the highest copy accepted in the same run, and that copy becomes the winner.
2. In every other case the guard never goes down. With no accepted copy left, the guard stays and there is no winner. A guard left
   by a purge, or by a copy that is not the held winner, is never lowered.
3. `checkCommit` enforces the same rule for every adapter: a lower guard is legal only when the winner before the commit was the
   copy the guard named, that copy is recorded as refused after it, and the new guard names the new winner. Anything else is still
   `guard_regression`.
4. The changes reported for the screen name the restored version.

## Acceptance criteria

- [ ] A member's stolen device writes version 2 of another author's record and is then revoked: version 1 is back, equal to a client
      that saw the revocation first; a later version 2 by an honest author is accepted
- [ ] EC-346 in both orders through `pullLoop` ends in the same state
- [ ] The server replaying version 1 while version 2 is accepted, after a purge, or after a refused copy that never won, changes nothing
- [ ] No existing assertion is dropped or weakened
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-95-refused-winner.md` passes

## Out of scope

- Changes to `docs/`, `pull.ts`, `maintenance.ts` and the SQLite schema.

## Open questions

_None._

## Log

### 2026-12-29 — Claude Opus 5.6 — Planner

Found by the P5-93 regression and a second case reproduced in its review. The EC-346 test Codex wrote for P5-93 is in
`packages/sync-core/test/e2e/refused-winner.test.ts` as a start; it fails until requirement 1 is met.
