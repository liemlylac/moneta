---
id: P2b-05d
title: Spec what a session may do before its first device certificate (INVARIANT #12 versus #19)
phase: 2b
status: review
size: S
risk: high
tier: A
human_review: required
depends_on: [P2b-05a]
allowed_paths:
  - docs/identity-and-auth.md
  - docs/crypto-spec.md
  - docs/client-verification.md
  - tasks/P2b-05d-spec-provisional-session.md
  - tasks/QUESTIONS.md
allow_protected:
  - docs/identity-and-auth.md
  - docs/crypto-spec.md
  - docs/client-verification.md
verify:
  - grep -q '^### Sessions without a device certificate' docs/identity-and-auth.md
  - pnpm format:check
max_diff_lines: 260
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P2b-05d-spec-provisional-session
attempts: 1
---

## Goal

The spec says how a device logs in, restores its keys and uploads its first certificate, without
contradicting an INVARIANT. Split out of P2b-05a Q4 so the rest of that ticket can land.

## Context

- `AGENTS.md` — INVARIANTS #12, #13, #19, #27
- `docs/identity-and-auth.md` § SSO, § After login, § DPoP, § Devices
- `docs/crypto-spec.md` § Device certificate, § Device revocation, § Recovery
- `tasks/P2b-05a-spec-api-decisions.md` Log (Q4, review finding 1 and 5, decision round R1 and R5)
- `packages/crypto/src/revocation.ts` (a space missing from the cutoffs invalidates every record there)

## Requirements

1. Write option (A) below, picked by the human, as `### Sessions without a device certificate`.
   The list of what a provisional session may do is closed: the actions named in (A), plus the
   deactivation of one device at the cap described in item 2. "No signed object from it" means
   nothing signed by the uncertified key; the UMK-signed first certificate is accepted.
2. Also write (decision round R5, agreed by the judge and both analysts):
   - the uncertified read of the own key directory returns only public keys and rotations, no
     devices and no revocations, in a distinct shape that never triggers W2;
   - escrow setup and change need a certified device once the account has a UMK;
   - first registration uploads UMK, UEK binding, backup blob and first certificate in one call, so
     a crash cannot leave an account with a UMK and no certified device;
   - at the 5-device cap, a certificate for this session's key that verifies under the account's UMK
     proves possession of the UMK: the refusal `device_limit_reached` then carries the device list,
     the session may deactivate one device and retry, and the signed `device_revocation` with real
     cutoffs follows after sync (a revocation without cutoffs would void that device's history).

## Acceptance criteria

- [x] The section exists and no INVARIANT contradicts it (the human has amended #12 if (A) is chosen)
- [x] A user who lost all five devices and holds the recovery key can finish a restore on paper
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-05d-spec-provisional-session.md` passes

## Out of scope

- Endpoint shapes (P2b-05b), code

## Open questions

Answered 2026-12-22: (A). Kept for the record.

**Which INVARIANT gives way?** INVARIANT #12: "every DPoP proof is signed by a device key whose
certificate chains to the author's UMK". INVARIANT #19 binds an SSO token to "the request's DPoP key"
at login, when a new device cannot have a certificate yet. They cannot both hold as written.

- **(A) Amend #12 (recommended).** "Every record, and every DPoP proof outside a provisional session,
  is signed by a device key whose certificate chains to the author's UMK." A provisional session is
  a login or registration whose key has no certificate yet. It may only refresh, upload its first
  certificate (for the same key), download the backup blob, read its own public keys, use its own
  to-device inbox, run the escrow check, and log out. Clients accept no record or signed object from it.
- **(B) Amend #19.** No DPoP before certification: login returns a 10-minute single-purpose setup
  token, and the SSO nonce is bound to the thumbprint of the key that will be certified. Weaker: the
  token is a bearer secret, and a TLS terminator that captures the login can use it to register its own
  UMK on a new account.

## Log

### 2026-12-22 — Claude Opus 5.6 — Planner

Split from P2b-05a after its review. Every option breaks an INVARIANT as written, so
`docs/ai-workflow.md` § Autonomous decisions step 4.1 leaves it to the human.

### 2026-12-22 — Human — answer

"Amend #12": option (A). INVARIANT #12 in `AGENTS.md` is amended in the same commit; #19 is unchanged.
The ticket is `todo` and starts once P2b-05a is done.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Wrote option (A) as identity-and-auth § Sessions without a device certificate (with § At the device
cap); crypto-spec and client-verification only link to it or are made consistent with it.

Walk-through on paper (step: what a crash leaves; what a lying server gets):

- **First registration** (account, recovery key confirmed, keys and blob stored, first upload,
  escrow setup). Crash before the upload: account without a UMK, next login is provisional, stored
  keys are uploaded or new ones are made (new recovery key). Answer to the upload lost: identical
  repeat succeeds. Crash after it: certified, no escrow or a pending pair; setup is offered again with
  the recovery key typed. Lying server: it can drop or refuse the upload (visible failure); it holds
  only public keys and ciphertext and cannot certify anything.
- **New device, device link** (login, QR, keys over the channel, certificate back, upload). Crash
  before the keys are stored: link again; after: upload from storage. Lying server: it relays opaque
  messages; the channel is keyed by the QR secret; a read with other keys stops the upload.
- **Restore with escrow** (login, own-keys read, backup blob, cloud value, escrow check, decrypt,
  upload, sync, confirm a pending pair). Crash during the check: one attempt charged (existing rule);
  before the upload: repeat; before the confirm: the pair stays pending. Lying server: wrong `userId`,
  blob or `pepper` fails the AEAD; other public keys stop the upload; a false lockout leaves the
  recovery key.
- **Restore with the recovery key**: the same without cloud value and check. A wrong or old blob does
  not open.
- **All five devices lost**: restore, upload refused with `device_limit_reached` and the list, choice
  stored, one deactivation, retry, certified, full pull, signed revocation with cutoffs; the other
  four are then revoked as usual. Crash after the deactivation: retry is accepted (four active) and
  the stored choice is still revoked. Storage wiped: the offer on any certified device. Lying server:
  a false refusal or list can make the user pick a device, but only one with a certificate under the
  UMK, and the user chooses; it could block that device without the trick.
- **Account with no keys, falsely**: with a cloud value the client stops; without one (web, escrow
  off) it asks, and new keys would show as a UMK change to contacts (W1b). Availability, no leak.

Readings (conservative), for the reviewer:

1. The list is closed and has no escrow setup, so at registration escrow setup moved after the first
   upload (was: before it), and setup, change and confirm always need a certified device.
2. § Devices said revocation removes the certificate from the key directory. That voids the history
   the cutoffs keep (crypto-spec § Device revocation), so it now says the certificate stays.
3. "A client refuses to sign a sixth certificate" now applies to a client that sees five; the
   restoring device cannot.
4. Added rules: a certificate for a revoked or deactivated id or key is refused; the first upload is
   refused once a UMK exists; keys different from the backup or link stop the upload; no new UMK while
   a cloud value exists; "own" inbox = addressed to this device, sends only to the own user; one
   deactivation per refusal; the revocation waits for a full pull.
5. "Upload its first certificate" includes the one-call first upload on an account without a UMK.

For the Planner: the first upload is one atomic call over data that server.md puts in two ports
(`Users`/`Devices`, `Keys`, both keyed by `user_id`), so P2b-05b and P3 must give it one port method;
`device_limit_reached` and the refusal of other calls need their codes in the catalogue. Residual, as
for any revocation: a server that withholds records or spaces during the pull lowers the cutoffs.

Gate run 1 failed `pnpm test`: `apps/cli/test/hostile-api.test.ts` requires one implemented attack per
row of client-verification § Hostile-server tests, so two new rows were taken out again. Follow-up
for the Planner, as rows with their tests: "Serve a restore keys unlike its backup → no certificate
uploaded" and "Report no keys for an escrowed account → no new UMK".

### 2026-12-22 — Claude Sonnet 5.6 — Reviewer: APPROVE (431fef7)

Gate passes. (A), requirement 2 and the four executor readings hold. Six edge cases with rule text.

### 2026-12-22 — Claude Opus 5.6 — Planner (small decisions, folded in after the APPROVE)

All six only tighten: a provisional session ends after 1 hour and at a password change or reset; a
registered `device_id` or key is refused; the signed certificate is stored for an identical retry;
never-accepted keys are discarded; no revocation while a space is incomplete; "until it is certified".
Revisit if: users with a slow restore hit the hour.

### 2026-12-22 — Claude Sonnet 5.6 — Reviewer (cd495fb): CHANGES REQUESTED, fixed

The planner's "no revocation while a space is incomplete" could wait on the lost device itself, for
ever. Replaced with the reviewer's text: its own stubs do not hold it back, and the user may revoke anyway.
