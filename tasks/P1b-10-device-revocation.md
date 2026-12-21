---
id: P1b-10
title: Device revocation records and compromised-device key rotation
phase: 1b
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-05, P1b-08, P1b-32]
allowed_paths:
  - packages/crypto/src/v2/revocation.ts
  - packages/crypto/test/v2/revocation.test.ts
  - packages/crypto/src/v2/records.ts
  - packages/crypto/test/v2/records-stub.test.ts
allow_protected:
  - packages/crypto/test/v2/records-stub.test.ts
verify:
  - test -f packages/crypto/test/v2/revocation.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/revocation.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 800
roadmap:
  - Device revocation records; `compromised` path rotates UMK/UEK (if the proposal is accepted)
claimed_by: claude-opus-5-5
branch: task/P1b-10-device-revocation
attempts: 2
---

## Goal

Cryptographic device revocation; the `compromised` path rotates UMK/UEK and starts new epochs.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `docs/crypto-spec.md` § Device revocation (as decided in P1b-01), § Integrity against a
  withholding server rule 2 (stubs: certificate chain, revocation cutoff included)
- `docs/client-verification.md` § Record pipeline step 2 (`revoked_device`)
- `tasks/P1b-32-keyring-head-code.md` and its merged code (`verifyStub`, `StubEnvelope`)

## Requirements

Implement exactly what P1b-01 accepted: the device-revocation proposal is in
`docs/crypto-spec.md` § Device revocation.

Revocation cutoff on records **and stubs** (crypto-spec § Integrity rule 2, client-verification
pipeline step 2): a revoked device's record or stub is valid only at or below that space's
`dev_seq` cutoff; above it → `revoked_device`. Add it to both `verifyRecord` and `verifyStub`
(P1b-32) through one shared check, e.g. an optional revocation (with its cutoffs) in their
contexts; a test covers a stub above the cutoff and one at it. Existing `records-stub.test.ts`
cases change only if the new context field forces it.

## Acceptance criteria

- [x] Records from a revoked device past its cutoff are rejected
- [x] A stub from a revoked device above its space cutoff → `verifyStub` fails with
      `revoked_device`; a stub at the cutoff is accepted; `verifyRecord` and `verifyStub` use one
      shared cutoff check
- [x] After a `compromised` rotation, the old UEK cannot open any new epoch key
- [x] Two conflicting UMK rotations produce a blocking-warning result
- [x] `scripts/ai/gate.sh tasks/P1b-10-device-revocation.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).

### 2026-12-19 — Claude Opus 5.5 — Planner

Added the stub revocation-cutoff duty (crypto-spec rule 2 as merged by P1b-28 … P1b-30; P1b-32
leaves it here). `depends_on` gains P1b-32 (it creates `verifyStub`); `allowed_paths` gains
`records.ts` and `records-stub.test.ts`, the latter in `allow_protected` because the spec rule
applies to the context P1b-32 defines (orchestrator allowance under the human's full-automation
instruction).

### 2026-12-19 — Claude Opus 5.5 — Planner (review round 2)

Review round 2: stub-cutoff acceptance criterion; the stale "if P1b-01 rejected" line replaced
(the proposal is in crypto-spec § Device revocation); Context names rule 2, pipeline step 2 and
P1b-32.

### 2026-12-21 — claude-opus-5-5 — Executor

`src/v2/revocation.ts`: `device_revocation` / `umk_rotation` codecs (labels `…:v2` are the version
marker), `buildRevocationIndex` (UMK-verified, per user, strictest merge), `withinRevocationCutoff`,
`rotateCompromised` (steps 1–2), `evaluateUmkRotations` (W1 / W1b). OSS compared: Keybase PUK
rotation on revoke (BSD-3), Matrix cross-signing reset, TUF double-signed root rotation (Apache-2.0);
the spec already matches TUF, nothing imported. Spec readings, reviewer please check:

- a space missing from `cutoffs` means cutoff 0 (every record from the device there is invalid);
- a revocation verifies under any UMK the caller passes for that user (old or rotated);
- a chain of rotations from the pinned UMK (two compromises while offline) is W1b: the second
  link is "not signed by the pinned UMK"; rotations ending at the pinned UMK are history, ignored;
- a directory UMK other than the single rotation's `new_umk_pub` is W1b (`presented_mismatch`).

Follow-up: steps 3–4 (recovery key, epochs) by callers; W2 directory check (cut for diff size).

### 2026-12-21 — Orchestrator

Review round 1: CHANGES REQUESTED at 7781011 (cutoff not wired into `verifyRecord` / `verifyStub`;
no encoding known-answer test). `max_diff_lines` raised 500 → 800 so the required `records.ts`
wiring fits; rotation verdicts stay in this ticket. W2 (directory omits a held revocation) is not an
acceptance criterion here; it goes to a follow-up ticket.
