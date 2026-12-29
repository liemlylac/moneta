---
id: P1b-39
title: Spec what a UMK rotation re-signs and how readers judge old keys
phase: 1b
status: review
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-37, P5-32, P5-34]
allowed_paths:
  - docs/crypto-spec.md
  - docs/client-verification.md
  - docs/identity-and-auth.md
allow_protected:
  - docs/crypto-spec.md
  - docs/client-verification.md
  - docs/identity-and-auth.md
verify:
  - grep -q 'After a rotation' docs/crypto-spec.md
  - git diff --exit-code develop -- packages
max_diff_lines: 300
roadmap: []
claimed_by: codex
branch: task/P1b-39-umk-rotation-aftermath
attempts: 0
---

## Goal

After a compromised rotation the thief's old UMK can no longer revoke or certify anything, no genuine
revocation is lost, and history stays verifiable for old, fresh and offline readers.

## Context

- `AGENTS.md` — INVARIANTS #8, #12, #13, #27
- `docs/crypto-spec.md` § Device certificate, § Device revocation, § Genesis, § Signed objects
- `docs/identity-and-auth.md` § Devices, § At the device cap; `docs/client-verification.md` W1, W1b, W2, W8
- `packages/crypto/src/revocation.ts`, `records.ts` (the certificate check)
- `tasks/P5-19-directory.md` § Decisions (the admission rule, settled); EC-70, EC-71

## Requirements

1. Write the admission rule of P5-19 § Decisions into crypto-spec § Device revocation as **After a rotation**.
2. Say what the rotating client does, in order: fetch the directory and its personal space first; the user
   confirms each held revocation it carries over (never automatic, else a thief's revocation is laundered);
   re-sign the confirmed ones under the new UMK; store the whole bundle locally; publish rotation, UEK
   binding, certificates and revocations all or nothing.
3. Say what a second own device does with a revocation only it holds, and how it gets the new UMK and UEK.
4. Say how a reader that pins only the new UMK verifies the history of a revoked device. A certificate and a
   revocation published apart fail open when the server withholds the revocation. Give at least two options
   with their encodings; if one needs a new signed object or label, set `blocked` with the options.
5. No change to an existing encoding or vector.

## Acceptance criteria

- [x] Each rule names the warning or error a reader shows when a server withholds or reorders one part
- [x] Worked cases: thief revokes a good device before and after the rotation, a genuine revocation learned
      late, an interrupted publish, two rotations in a row, a fresh contact
- [x] EC-70 and EC-71 are answered or restated
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-39-umk-rotation-aftermath.md` passes

## Out of scope

- Code (P5-19, P5-57 and a later crypto ticket).

## Open questions (all decided: A, see the Log)

### How does a fresh reader verify revoked-device history? (requirement 4)

A fresh contact pins B after A → B. A's certificate is inadmissible. An ordinary B certificate
for the revoked DSK verifies even if the server strips every revocation. W2 cannot detect an
omission on first sight. Atomic publication alone cannot force atomic delivery.

Both proposals use existing canonical encodings. C = enc(device_cert), R = enc(device_revocation),
S = its current UMK signature. Require matching user, server and device throughout. Never issue
an ordinary current certificate for that revoked device. Both proposals require a new label.

- **A (recommended)** Sign a history-only certificate under B over
  `lp("moneta:device-history:v2", lp(C, R))`. Carry the revocation inside the certificate.
  Its signature authenticates both fields together. Also publish the ordinary signed revocation
  for existing readers. Enforce the embedded limits even if that separate copy is missing.
  This keeps the proof self-contained, including when verifying genesis offline.
- **B** Sign a reference under B over
  `lp("moneta:device-history-ref:v2", lp(C, SHA-256(lp(R, S))))`.
  Require the exact referenced revocation and verify S under B before using C. This reuses
  directory evidence but readers must retain both pieces and retry when they arrive apart.

For either option bind the strictest confirmed limits at issuance. Missing or invalid proof
means `bad_device_cert` (W3), never fallback to A. Permit only historical record verification
through the inclusive cutoff, including genesis checks. Above it return `revoked_device` (W3).
Never authorize DPoP or ephemeral events. Reissue under the next UMK on each subsequent
rotation (using the original device fields). Neither option reveals a later withheld tightening
to a reader that has never seen it.

### How should multiple revocations combine? (EC-71)

- **A (recommended)** Keep the implementation's per-space minimum, absent means zero,
  compromised dominates. A later cutoff 8 cannot restore records 6–8 after cutoff 5.
- **B** Allow a confirmed increase to supersede 5. This would need a separate change to
  P5-19's durable admission rule and authenticated ordering. Never order by revoked_at.

### What if the rotating user disputes a held revocation? (EC-70)

A thief revokes a good device at zero before rotation. Readers that admitted it retain zero
and show W2 if it disappears. After observing the rotation even during W1b, reject new A
revocations and certificates. An offline reader cannot date an A signature before learning
the rotation.

- **A (recommended)** Preserve held evidence under its admitting key for W2 comparison only
  in the directory, never re-sign a disputed entry. Keep local enforcement, retire the disputed
  device identity and re-enrol with a new DSK and device ID. Fresh readers cannot use disputed
  history pending confirmation.
- **B** Omit disputed entries from publication. Existing holders remain blocked by W2 until
  the discrepancy is resolved. Never silently clear their local evidence.

### What if a second device alone holds a genuine revocation?

If the rotating device already issued an unrestricted B certificate, a server can replay it
alone even after a late correction. Neither history proof retroactively bounds that certificate.

- **A (recommended)** Restore the second device via trusted device linking or the new recovery
  backup, retaining its evidence. Verify the restored UMK and UEK against the accepted rotation
  and binding. Require user confirmation before re-signing. If an unrestricted certificate
  escaped, rotate again and issue only bounded history for that device. Readers still on B
  remain exposed until they learn the next rotation.
- **B** Re-sign and publish under B alone. Holders enforce the cutoff and W2 but fresh readers
  can still be shown the unrestricted certificate alone.

## Log

### 2026-12-23 — Claude — Planner

From the P5-19 decision round. Runs after P5-32, which edits the same document.

### 2026-12-29 — Codex — Executor

Blocked at contract check as required by item 4. No spec, encoding, vector or code changes.
P5-19 settles admission but records.ts requires a UMK-signed certificate and revocation.ts
allows an absent index entry. Neither existing signature binds a DSK to its limits.
Proposed decisions above cover fresh readers, late evidence and EC-70/71.
For resumption, fetch directory and personal space first, confirm each carry-over, persist
the complete signed bundle before atomic publication and retry identical bytes after interruption.
For A → B → C, sequential readers see W1 twice, an A reader presented C directly gets W1b.
Package diff against develop was empty. No gate, tests or mutation checks for this ticket-only handoff.

### 2026-12-29 — Claude Opus 5.6 — Planner (autonomous decision, small)

Checked `revocation.ts` (`buildRevocationIndex` keeps the per-space minimum, absent = 0) and P5-19 § Decisions. All four: **(A)**.
In each case A is the stricter option, and nothing has been released.

1. **History-only certificate** with the revocation inside. It fails closed: withholding any part leaves no usable certificate.
   (B) needs two pieces to arrive together for the same guarantee. Revisit if: the certificates get too large in a directory answer.
2. **Strictest cutoff wins** (EC-71 answered: intended). It is order-free, so every client converges.
3. **A disputed revocation is never re-signed**; the device re-enrols with a new key and ID. (B) leaves readers in W2.
   State plainly in the spec that fresh readers do not see the disputed device's history until the user confirms a cutoff.
4. **Second device: link again, keep its evidence, confirm, re-sign**; rotate again if an unrestricted certificate escaped.

Write the spec now. The new label and encoding are added to crypto-spec as text; code and new vectors are a separate crypto ticket,
and `vectors-v2.json` does not change. Name what that ticket must implement at the end of your Log entry.

### 2026-12-29 — Codex — Executor (resumed)

Applied the four planner decisions in the crypto, device and reader specs. EC-70 separates
held evidence from new admissions, including during W1b. EC-71 keeps the strictest limits.
Re-sign only still-verified contact keys. A missing binding stops sealing with a key mismatch.
Worked through disputed and late evidence, interrupted publication, sequential rotations
and first contact. The alternative reference encoding remains above for comparison.
Skill check passed (scope, Prettier and both verify commands), as did git diff --check.
Docs only, no executable branches to mutate or package changes. Full gate left to committer.
Follow-up crypto ticket must implement the device_history codec, label, signing, nested identity
validation, bounded record/stub and genesis verification, exclusion from live authentication,
rotation issuance and new positive and negative vectors without changing existing vectors.

### 2026-12-29 — Claude Opus 5.6 — Review: APPROVE

Read the whole diff against requirements 1–5, the four decisions and P5-19 § Decisions. The history signature follows the general rule
`lp(label, enc(object))`; its nested encodings are length-prefixed and no existing label or encoding changes. The W1 / W1b cases match
`evaluateUmkRotations` (an A reader shown C holds two unapplied rotations: blocked). The minimum cutoff matches `buildRevocationIndex`.
Not covered here: where a directory answer carries `device_history` (client-api and `@moneta/protocol`). The follow-up ticket owns it.
