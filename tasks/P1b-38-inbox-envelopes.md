---
id: P1b-38
title: Spec and implement the sealed to-device inbox envelopes for SAS, QR verify and device link
phase: 1b
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-37]
allowed_paths:
  - docs/crypto-spec.md
  - packages/crypto/src/inbox.ts
  - packages/crypto/src/index.ts
  - packages/crypto/test/inbox.test.ts
  - packages/crypto/test/e2e/inbox.test.ts
allow_protected:
  - docs/crypto-spec.md
verify:
  - test -s packages/crypto/test/inbox.test.ts && test -s packages/crypto/test/e2e/inbox.test.ts
  - pnpm -F @moneta/crypto exec vitest run --passWithNoTests=false
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json packages/crypto/test/vectors.json
max_diff_lines: 520
roadmap: []
claimed_by: codex
branch: task/P1b-38-inbox-envelopes
attempts: 0
---

## Goal

The opaque `ciphertext` of a to-device inbox message has one specified, versioned byte format per
type, so the server can neither read nor forge a SAS, verify or device-link message.

## Context

- `AGENTS.md` — INVARIANTS #2, #3, #8, #12, #13, #27
- `docs/crypto-spec.md` § Key hierarchy, § Device link, § SAS and QR, § Encodings, § Keyring and epochs (HPKE use)
- `docs/client-verification.md` § What the client takes from the server (inbox row)
- `packages/crypto/src/hpke.ts`, `sas.ts`, `device-link.ts`, `identity.ts`
- `tasks/P2b-05b-spec-catalogue-auth-keys.md` § Decisions, Q1 and Q2

## Requirements

1. Spec first, in crypto-spec § SAS and QR: every envelope starts with a version byte `0x01`.
   - `sas` and `verify`: signed by the sender's certified DSK under a new label, then sealed with the
     protocol's HPKE suite to the recipient's UEK. The signature binds type, sender (`user_id`,
     `server_name`, `device_id`), recipient (`user_id`, `server_name`, `device_id`), `transaction_id`,
     step and body. The HPKE `info` binds the recipient and the type.
   - `link`: `0x01`, then the sender's public ephemeral key on the first message, then the
     `LinkChannel` ciphertext. No signature: the QR secret authenticates it.
2. Functions to seal and open each type. Opening verifies the version, the certificate chain to a
   pinned or verified UMK, the signature and every binding before returning a body. Each failure is a
   `RecordError`-style coded error, never `null`.
3. A UEK is used only with its UMK signature checked (INVARIANT #13).
4. No new primitive, no change to existing encodings or vectors.

## Acceptance criteria

- [ ] Round trip of each SAS step, a verify secret and both directions of a device link
- [ ] Changing the type, sender, recipient device, `transaction_id`, step, version byte or any
      ciphertext byte fails with a code; so does a revoked or uncertified sender
- [ ] e2e: a full SAS and a full device link run over an in-memory relay that only sees opaque bytes
- [ ] Unit tests cover every new export, failure paths included
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-38-inbox-envelopes.md` passes

## Out of scope

- Inbox endpoints and DTOs (P2b-05b, P2b-12), client flows (P5-54, P5-55).

## Open questions

_None._

## Log

### 2026-12-23 — Claude — Planner

From P2b-05b Q1 and Q2 (small decisions, `tasks/QUESTIONS.md`).
