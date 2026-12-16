---
id: P1b-11
title: Withholding detection: dev_seq/version accounting, seen, checkpoints
phase: 1b
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-07]
allowed_paths:
  - packages/crypto/src/v2/integrity.ts
  - packages/crypto/test/v2/integrity.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/integrity.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/integrity.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 500
roadmap:
  - Withholding detection: `dev_seq` / `version` accounting, stubs, `seen`, checkpoints (if accepted)
claimed_by: Claude Opus 5.5
branch: task/P1b-11-withholding-detection
attempts: 0
---

## Goal

Clients detect a server that hides records, rolls back a version or hides a revocation.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `docs/crypto-spec.md` § Integrity against a withholding server (as decided in P1b-01)

## Requirements

Implement exactly what P1b-01 accepted, as pure functions over a space's held records and
stubs. If rejected, set this ticket to `done` with a Log line saying so.

## Acceptance criteria

- [x] A missing `(device, dev_seq)` marks the space incomplete
- [x] A version n without a version n − 1 present is rejected (inflation test)
- [x] A record referencing an unknown `keyringHead` blocks writing
- [x] `scripts/ai/gate.sh tasks/P1b-11-withholding-detection.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`

## Open questions

- Non-blocking, for the spec owner: rule 3 rejects version n without n − 1, but rule 2/7 purge
  stubs after 90 days, so a fresh device would reject a live record whose older stub was purged.
  Implemented strictly as written (fail-safe); the spec may need a floor rule for versions.
  Reviewer recommends a P1b-01 follow-up: apply the version chain only to versions whose
  `(author_device_id, dev_seq)` is above the rule-7 floor. Strict until the spec decides.
- Spec gap (follow-up, not this ticket): a checkpoint floor can claim `MAX_SAFE_INTEGER`; cap
  floors at the checkpoint's own `seen`.

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).

### 2026-12-15 — Claude Opus 5.5 — Executor

Added `src/v2/integrity.ts`: pure functions over a space's verified records and stubs —
`assessSpace` (dev_seq gaps as ranges incl. `seen` refs, floors, equivocation, inflation,
missing `keyringHead`, newest epoch), `writeAllowed` (rule 5), `purgeFloors`, and checkpoint
helpers `seenFor`, `completeFloors`, `checkpointDue`. Decisions: a `keyringHead` counts as held
only via a full record at that version or newer (a stub does not); records nobody can open still
count for accounting; gaps are ranges so a hostile `seen` cannot exhaust memory. Gate passed
first run. Reviewer: check the open question and the `keyringHead` "version or newer" reading.

### 2026-12-16 — Claude Opus 5.5 — Executor (review round 1)

All six findings checked against crypto-spec rules 3/4/7 and client-verification; all applied:
inflation flags every version above the first missing one ({1, MAX − 1, MAX} flags both);
`complete` includes `inflated`; a `keyringHead` is held only via an entry with `inner`;
`purgeFloors` filters members first and skips a malformed checkpoint (#27); `byDevice` pushes in
place; tests add a same-dev_seq fork with valid prev_hash, higher-first inputs, head dedup. The
branch was checked out in another worktree: this round is on `…-review` (from fce5d91).

- 2026-12-16 — Review (Claude Opus 5.5, same vendor; no different-vendor reviewer was available,
  the human accepted this): round 1 at fce5d91 CHANGES REQUESTED (blocker: inflation check not
  transitive, {1, MAX − 1, MAX} left MAX accepted; plus `complete`, opened `keyringHead`,
  `purgeFloors` stall, fork test). Round 2 at a68112e APPROVE; 19 mutants, every fixed line killed.
  Follow-up nits: test the `Math.max` for highest `seen` (:154) and in `fullVersion` (:134); a
  `keyringHead` held only via an inflated opened copy still passes `writeAllowed` (write gating
  should also check `complete`). Open questions stay with a P1b-01 spec follow-up.
- 2026-12-16: Merged into `develop` with the human's approval.
