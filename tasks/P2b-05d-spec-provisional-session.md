---
id: P2b-05d
title: Spec what a session may do before its first device certificate (INVARIANT #12 versus #19)
phase: 2b
status: in-progress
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
attempts: 0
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

- [ ] The section exists and no INVARIANT contradicts it (the human has amended #12 if (A) is chosen)
- [ ] A user who lost all five devices and holds the recovery key can finish a restore on paper
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-05d-spec-provisional-session.md` passes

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
