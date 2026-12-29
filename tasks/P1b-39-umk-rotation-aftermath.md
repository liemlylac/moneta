---
id: P1b-39
title: Spec what a UMK rotation re-signs and how readers judge old keys
phase: 1b
status: in-progress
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

- [ ] Each rule names the warning or error a reader shows when a server withholds or reorders one part
- [ ] Worked cases: thief revokes a good device before and after the rotation, a genuine revocation learned
      late, an interrupted publish, two rotations in a row, a fresh contact
- [ ] EC-70 and EC-71 are answered or restated
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-39-umk-rotation-aftermath.md` passes

## Out of scope

- Code (P5-19, P5-57 and a later crypto ticket).

## Open questions

_None._

## Log

### 2026-12-23 — Claude — Planner

From the P5-19 decision round. Runs after P5-32, which edits the same document.
