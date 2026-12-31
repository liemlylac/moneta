---
id: P5-101
title: Apply the fixed place and the signer rule to opening snapshots
phase: 5
status: blocked
size: S
risk: high
tier: A
human_review: required
depends_on: [P5-97]
allowed_paths:
  - packages/crypto/src/history.ts
  - packages/crypto/src/keyring-writer.ts
  - packages/crypto/test/snapshot-eligibility.test.ts
  - packages/crypto/test/snapshot-versions.test.ts
  - packages/crypto/test/scenario.test.ts
allow_protected:
  - packages/crypto/test/snapshot-versions.test.ts
  - packages/crypto/test/scenario.test.ts
verify:
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json packages/crypto/test/vectors.json
  - test -s packages/crypto/test/snapshot-eligibility.test.ts
  - pnpm -F @moneta/crypto exec vitest run --passWithNoTests=false
  - pnpm typecheck
max_diff_lines: 450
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

- [ ] A demoted inviter's later record with a lower id is ignored and the view stays confirmed with the genuine amounts
- [ ] The same record at the right `dev_seq` but another device is ignored; two joiners in one transition each get their own place
- [ ] A from-join inviter that is still an admin repairs a refused version 1; once demoted it cannot
- [ ] Two eligible ids leave the view unconfirmed in both orders
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-101-snapshot-eligibility.md` passes

## Out of scope

- The wallet view and the repair triggers in sync-core (P5-35), and the frozen vectors.

## Open questions

1. The position helper must be available through the package root (AGENTS.md package export rule).
   `packages/crypto/src/index.ts` and the pinned export list in `packages/crypto/test/crypto-surface.test.ts`
   are outside allowed_paths. (A) Authorize both files (recommended). (B) Keep the helper internal to
   history.ts, which would violate the package export rule for its downstream consumers.
2. `buildSnapshotUpdate` receives only the previous record id/version/payload and the current epoch view.
   Neither identifies the verified admitting inviter once the epoch advances. The spec requires a verified
   admission match and an eligible signer, including an inviter retry after refusal. (A) Pass the verified
   admission explicitly and authorize the existing caller in `packages/schema/test/snapshot-versions.test.ts`
   (recommended). (B) Keep the existing signature and refuse from-join repairs without verified admission,
   which cannot satisfy the required repair case. The current payload alone cannot establish eligibility.

## Log

### 2026-12-30 — Claude Opus 5.6 — Planner

Code of P5-97 in the crypto package; P5-35 builds on it.

### 2026-12-31 — Executor — Contract check

- Read the ticket, P5-97 handoff, snapshot selection spec, history and keyring writer contracts, and callers.
- Blocked before code changes on the package export scope and missing verified admission in the update builder.
- No tests or gate run. No commit or push.
