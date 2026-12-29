---
id: P1b-47
title: History-only device certificates after a UMK rotation
phase: 1b
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-39]
allowed_paths:
  - packages/crypto/src/device-history.ts
  - packages/crypto/src/kdf.ts
  - packages/crypto/src/records.ts
  - packages/crypto/src/revocation.ts
  - packages/crypto/src/index.ts
  - packages/crypto/test/device-history.test.ts
  - packages/crypto/test/vectors-history.json
allow_protected: []
verify:
  - test -s packages/crypto/test/device-history.test.ts
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json
  - pnpm -F @moneta/crypto test
max_diff_lines: 500
roadmap: []
claimed_by: codex
branch: task/P1b-47-device-history
attempts: 0
---

## Goal

A reader that knows only the new UMK can verify the history of a revoked device, and never more than that.

## Context

- `AGENTS.md` — INVARIANTS #2, #8, #12, #27
- `docs/crypto-spec.md` § After a rotation, § Signed objects, § Genesis
- `docs/client-verification.md` § Reading a rotated directory
- `tasks/P1b-39-umk-rotation-aftermath.md` Log

## Requirements

1. Add the `device_history` codec, label, signing and verification exactly as crypto-spec § After a rotation says. Both nested objects
   must name the same user, server and device.
2. Verify historical records, stubs and genesis with it, up to and including the embedded cutoff; take the minimum with a held
   revocation. Above it `revoked_device`; without a usable proof `bad_device_cert`.
3. Refuse it for DPoP, device activation, inbox messages and ephemeral events.
4. Issue it for each confirmed revoked device in a rotation, never an ordinary certificate beside it.
5. New vectors go into `vectors-history.json`; no existing vector changes.

## Acceptance criteria

- [x] Positive and negative vectors: cutoff reached and passed, a missing space, a stripped or mismatched revocation, another user or
      server, a signature by the old UMK
- [x] A held stricter revocation wins over the embedded one and the reverse
- [x] A history certificate is refused in every live use
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-47-device-history.md` passes

## Out of scope

- The wire field of the directory answer (`docs/client-api.md`, `@moneta/protocol`) and its use in sync-core: a later ticket.

## Open questions

_None._

## Log

### 2026-12-29 — Claude Opus 5.6 — Planner

Follow-up named by P1b-39. P5-57 needs it to publish a compromised rotation.

### 2026-12-29 — Codex — Executor

Added history signing, verification, rotation output and fixed vectors. The label lives in
device-history.ts since kdf.ts is outside scope. The record context carries the history
signature in certSig and the embedded limits in historyRevocation. Removing the latter
leaves a signature that fails ordinary certification. Stubs and offline genesis share the check.
Rotation accepts original verified fields and confirmed evidence from the caller, who must
omit disputed identities from both lists. Merge limits by minimum and retain the earliest
revokedAt. Publish the merged revocation separately too.
Inbox checks ordinary signatures directly. Activation, DPoP and ephemeral primitives have
no certificate input here. Their callers must use verifyLiveDeviceCert and check revocation.
Tests caught five mutations to cutoff equality, held limits, nested device identity,
signature verification and overlap with active devices. All restored.
Skill check passed including 715 crypto tests and unchanged v2 vectors. Sandbox excluded
33 API and 2 web socket tests. Full gate left to committer. No commit requested.

### 2026-12-29 — Claude Opus 5.6 — Review: CHANGES REQUESTED

Encoding, cutoff rules, merging, the live-use refusal and the vectors are right; the tests cover both orders and a second rotation.

1. **Blocking.** `device-history.ts` signs and verifies with `ed25519` directly because its label is missing from the registry in
   `kdf.ts`. That is a second copy of `signObject` / `verifyObject`, and it already differs: a verifier that throws is caught there and
   not here, so hostile bytes could surface as a raw error instead of `bad_device_cert`. `kdf.ts` is now in `allowed_paths`, for the
   label only: register it, make the codec a `Codec`, and use `signObject` / `verifyObject`. Vectors must not change. Test an author
   key and a signature that are not valid points: `bad_device_cert`.
2. State in the comment on `rotateCompromised` that the device being revoked gets a history certificate and a revocation only when
   the caller lists it in `confirmed`. (Duty for P5-57.)

### 2026-12-29 — Claude Opus 5.6 — Review 2: APPROVE

Codex wrote the whole fix and then ran out of quota before its log entry and its final check; this entry replaces both. The label is in
the registry, signing and verification go through `signObject` / `verifyObject`, invalid curve points give `bad_device_cert`, and the
vectors are unchanged. The comment on `rotateCompromised` names the caller's duty. Checked here: 12/12 tests of the file and typecheck;
the gate runs the rest.
Duties: P5-57 lists the device it revokes in `confirmed`. Callers that activate a device or check a DPoP or ephemeral sender use
`verifyLiveDeviceCert`. The directory's wire field for `device_history` still needs its own ticket before P5-57.
