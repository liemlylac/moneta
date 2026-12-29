---
id: P5-95
title: Fall back to the accepted version when the winning copy is refused
phase: 5
status: review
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
max_diff_lines: 700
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

- [x] A member's stolen device writes version 2 of another author's record and is then revoked: version 1 is back, equal to a client
      that saw the revocation first; a later version 2 by an honest author is accepted
- [x] EC-346 in both orders through `pullLoop` ends in the same state
- [x] The server replaying version 1 while version 2 is accepted, after a purge, or after a refused copy that never won, changes nothing
- [x] No existing assertion is dropped or weakened
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-95-refused-winner.md` passes

## Out of scope

- Changes to `docs/`, `pull.ts`, `maintenance.ts` and the SQLite schema.

## Open questions

_None._

## Log

### 2026-12-29 — Claude Opus 5.6 — Planner

Found by the P5-93 regression and a second case reproduced in its review. The EC-346 test Codex wrote for P5-93 is in
`packages/sync-core/test/e2e/refused-winner.test.ts` as a start; it fails until requirement 1 is met.

### 2026-12-29 — Codex — Executor

Restore only a checked, complete copy after refusal of the exact signed guard holder. Keep purge and stub guards.
Tests caught disabling fallback and dropping either guard comparison. Restored all three. Full gate pending outside sandbox.

### 2026-12-29 — Claude Opus 5.6 — Review: CHANGES REQUESTED

The fallback is right when the refusal and the choice of the next copy happen in one run. Splitting `signedKey` out is fine.

1. **Blocking, reproduced.** The release works only in the run that refuses the winner. When that run has no published replay
   (`pending` or `held`), the winner is removed and the guard stays; the next, published run finds no winner to compare with, so
   version 1 stays lost for ever while a fresh client shows it. Steps: apply base, version 1, stolen version 2; make the replay
   pending; revoke and apply; then apply everything again. Keep removing the refused copy at once (INVARIANT #27).
   Fix: also release the guard when there is no winner before the run and the copy the guard names (same version and author) is
   held as a full evidence record that this run, or an earlier one, refused for one of the same reasons. Enforce the same rule in
   `checkCommit`. A guard with only a stub, no evidence, or another author's evidence stays. The refusal entry expires after
   30 days, so decide from this run's judgment, not from an old entry alone.
2. Test the same split where version 1 is `pending_key` when version 2 is refused and its key arrives later: it must end like a
   fresh client. My probe of this case was not conclusive.
3. Test a refusal by `bad_payload` and by `no_write_rights`, and that `bad_signature`, `unknown_device` and `equivocation` never
   release a guard.

`max_diff_lines` raised to 650 for these cases. This refines requirement 2: "the held winner" includes one refused in an earlier run.

### 2026-12-29 — Codex — Executor (fix round)

Sync now requires a current refusal and checks full evidence against the old guard when no winner remains.
checkCommit checks the same signed copy and allowed reasons against the committed rejection.
Covered unpublished replay, stale and expired refusals, another author's evidence, and a pending_key copy
whose epoch arrives later. The stub fixture now also compacts the full winner retained on revocation.
Shared adapter tests cover all six reasons from review. Tests caught removing the current-run check,
disabling evidence fallback, and substituting bad_signature for bad_payload. Restored all three.
Full skill check passed with 1,094 sync-core tests. Two web tests need sockets. Gate pending outside sandbox.

### 2026-12-29 — Claude Opus 5.6 — Review 2: APPROVE

All findings are fixed. A throwaway fuzz of 120 orders of arrival, revocation and outage always ended like a fresh client. Two rules
that protect the guard had no test that reached them (another author's held evidence; refused evidence beside another winner); I
added both and they are caught now. Production code unchanged. With only a stub of the refused copy left, the record stays empty.

`max_diff_lines` raised from 650 to 700: the two tests added in review 2 put the diff at 660.
