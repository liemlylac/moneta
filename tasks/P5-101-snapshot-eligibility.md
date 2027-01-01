---
id: P5-101
title: Apply the fixed place and the signer rule to opening snapshots
phase: 5
status: done
size: S
risk: high
tier: A
human_review: required
depends_on: [P5-97]
allowed_paths:
  - packages/crypto/src/history.ts
  - packages/crypto/src/keyring-writer.ts
  - packages/crypto/src/index.ts
  - packages/crypto/test/snapshot-eligibility.test.ts
  - packages/crypto/test/snapshot-versions.test.ts
  - packages/crypto/test/scenario.test.ts
  - packages/crypto/test/crypto-surface.test.ts
  - packages/schema/test/snapshot-versions.test.ts
allow_protected:
  - packages/crypto/test/crypto-surface.test.ts
  - packages/schema/test/snapshot-versions.test.ts
  - packages/crypto/test/snapshot-versions.test.ts
  - packages/crypto/test/scenario.test.ts
verify:
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json packages/crypto/test/vectors.json
  - test -s packages/crypto/test/snapshot-eligibility.test.ts
  - pnpm -F @moneta/crypto exec vitest run --passWithNoTests=false
  - pnpm -F @moneta/schema exec vitest run test/snapshot-versions.test.ts --passWithNoTests=false
  - pnpm typecheck
max_diff_lines: 600
roadmap: []
claimed_by: codex
branch: task/P5-101-snapshot-eligibility
attempts: 0
---

## Goal

`packages/crypto` accepts and writes opening snapshots exactly as `docs/spaces.md` now says.

## Context

- `docs/spaces.md` § Snapshot selection and cutoff (records and signers, later versions); Log of `P5-97`
- `packages/crypto/src/history.ts` (`VerifiedAdmission`, `SnapshotRecord`, `acceptOpeningSnapshot`, `walletView`, the builders)

## Requirements

1. `VerifiedAdmission` carries what the place needs, taken from the verified admitting transition: the device and `dev_seq` of its
   `epoch` record and the member's position. `SnapshotRecord` carries the author device and `dev_seq`. Export a helper that computes the
   position from the from-join members one transition admits, in the order of the spec.
2. `acceptOpeningSnapshot`: version 1 by place, device and an inviter that is still a room admin; later versions by a room admin with full
   history, or by the admitting inviter while still a room admin. Everything else is not live and raises no issue by itself.
3. The builders refuse to write what a reader would refuse: a version 1 at another place, a later version by another signer.
4. `buildTransition` refuses a from-join add together with a removal.
5. Fix the comment that says admins delete the others. Change existing tests only where they encode the old rule, and list each one in
   the Log.

## Acceptance criteria

- [x] A demoted inviter's later record with a lower id is ignored and the view stays confirmed with the genuine amounts
- [x] The same record at the right `dev_seq` but another device is ignored; two joiners in one transition each get their own place
- [x] A from-join inviter that is still an admin repairs a refused version 1; once demoted it cannot
- [x] Two eligible ids leave the view unconfirmed in both orders
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-101-snapshot-eligibility.md` passes

## Out of scope

- The wallet view and the repair triggers in sync-core (P5-35), and the frozen vectors.

## Open questions

_None._

## Decisions

2026-12-31, orchestrator, small (both follow `docs/spaces.md` as written):

1. **(A)** Export the position helper from the package root. `src/index.ts` and `crypto-surface.test.ts` are in scope, only for that export.
2. **(A)** `buildSnapshotUpdate` takes the verified admission as an explicit argument. It refuses an admission that does not match the
   snapshot's member, `historyFrom` and `admissionHash`, and a signer that is not a room admin with full history or the admitting
   inviter. The existing caller in `packages/schema/test/snapshot-versions.test.ts` may change only to pass it.

## Log

### 2026-12-30 — Claude Opus 5.6 — Planner

Code of P5-97 in the crypto package; P5-35 builds on it.

### 2026-12-31 — Executor — Contract check

- Read the ticket, P5-97 handoff, snapshot selection spec, history and keyring writer contracts, and callers.
- Blocked before code changes on the package export scope and missing verified admission in the update builder.
- No tests or gate run. No commit or push.

### 2026-12-31 — Claude Opus 5.6 — Orchestrator

Decided both scope questions (A, A). Back to `in-progress`.

### 2026-12-31 — Executor — Implementation

- Added admission device, sequence and position metadata; reader eligibility now enforces the reserved version 1 place and current room-admin rights, and later versions accept a full-history room admin or the admitting inviter while still a room admin.
- Exported bytewise from-join position calculation and guarded builders against out-of-place version 1 writes, mismatched admissions and ineligible update signers. `buildTransition` rejects a from-join add combined with removals.
- Updated `packages/crypto/test/snapshot-versions.test.ts` for the new signer/place rule, reserved sequence and later-version eligibility. Updated `packages/schema/test/snapshot-versions.test.ts` to pass the verified admission; updated `packages/crypto/test/crypto-surface.test.ts` for the helper export.
- Added coverage that a from-join inviter can write a later version while still a room admin and is refused after demotion.
- Added `packages/crypto/test/snapshot-eligibility.test.ts` for stable position ordering (including UTF-8 byte ordering) and the mixed transition refusal.
- Full ticket check passed: scope, eslint, prettier, workspace typechecks and tests; API and web socket-dependent tests were skipped by the sandbox. Frozen vectors unchanged. No gate run because the sandbox blocks sockets and `.git` writes; gate checkbox remains open.
- Did not run mutation tests. No commit or push.

### 2026-12-31 — Executor — Fix round

- Added coverage for a lower-id later snapshot from a demoted inviter, a wrong device at the correct reserved `dev_seq`, and two from-join members admitted in one transition receiving distinct positions.
- Added assertions that a still-admin from-join inviter's repaired version is accepted by the reader and that `buildSnapshotUpdate` refuses an otherwise valid admission with a changed `admissionHash`.
- Mutated each corresponding guard independently; all five mutations were caught by `snapshot-versions.test.ts`. Restored `history.ts` after each mutation.
- Full ticket check passed: lint, format, workspace typechecks, crypto/schema and other package tests; 35 socket-dependent tests were skipped by the sandbox. Frozen vectors unchanged.
- Gate not run because the sandbox blocks sockets and `.git` writes. No commit or push.

### 2026-12-31 — Claude Opus 5.6 — Orchestrator

Round 2 approved by Codex (gpt-6.2-sol) at 30a5af7, diff read and gate rerun by the orchestrator, merged. The left-over fixture gap is EC-373.
