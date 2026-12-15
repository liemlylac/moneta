---
id: P1b-17
title: Short authentication string for user-to-user verification
phase: 1b
status: done
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-03, P1b-05]
allowed_paths:
  - packages/crypto/src/v2/sas.ts
  - packages/crypto/test/v2/sas.test.ts
  - packages/crypto/test/v2/e2e/sas-verification.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/sas.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/sas.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 660
roadmap:
  - Short authentication string (emoji/number) for user-to-user verification
claimed_by: claude
branch: task/P1b-17-sas
attempts: 1
---

## Goal

SAS (emoji or digits) and QR verification that mark another UMK verified.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `docs/crypto-spec.md` § Short authentication string

## Requirements

1. Commit-then-reveal ephemeral exchange; SAS derivation and encodings per P1b-01.

## Acceptance criteria

- [x] Both sides derive the same SAS; a substituted ephemeral key changes it
- [x] Revealing a key that does not match the commitment fails
- [x] `scripts/ai/gate.sh tasks/P1b-17-sas.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).

### 2026-12-15 — Claude — Executor

Added `packages/crypto/src/v2/sas.ts`: `generateSasKeyPair`, `sasCommitment` /
`checkSasCommitment` (constant-time), `deriveSas` (HKDF `moneta:sas:v2`, 6 bytes, info exactly as in
§ SAS and QR; B's side requires and checks the commitment), `sasEmojiIndices` / `sasEmoji` (bits 0–41,
groups of 6), `sasDigits` (bits 0–38, groups of 13, + 1000), `SAS_EMOJI` (the spec table, copied
verbatim and checked against the doc byte for byte), `crossSignVerified` (cross_sign of the other UMK
via `signObject`), and verify QR type `0x02`: `encodeVerifyQr` / `decodeVerifyQr`, `checkVerifyQr`
(scanner), `verifyQrSecretReturned` (displayer), `newQrSecret`. Unit tests in `test/v2/sas.test.ts`;
e2e flow (3-message exchange, matching emoji/digits, A cross-signs B, MITM mismatch, late key swap
rejected) in `test/v2/e2e/sas-verification.test.ts` (path added to `allowed_paths` as requested).

`max_diff_lines` raised 300 → 660: the emoji table is only 4 lines; the overage is the mandatory
unit + e2e tests (~330 lines) and the verify-QR codec named in the Goal.

For review:

- `deriveSas` takes the caller's ephemeral secret and finds its role by matching its public key to
  `epk_A` / `epk_B`; it rejects `epk_A == epk_B` (a reflected key) and an all-zero X25519 result.
  The spec's `X25519(…)` is read as own ephemeral secret × peer ephemeral public; HKDF salt empty
  (§ Composition default).
- `transaction_id` is checked as a canonical lowercase UUID (field type `uuid`), not specifically v7.
- Participants (`user_id`, `server_name`, `umk_pub`) are validated with `crossSignCodec.valid`, so a
  SAS can only be derived for identities that can later be cross-signed.
- Verify QR: the optional `other_umk_pub` is one `lp` field holding `0x00` or `0x01 ‖ key`, per
  § Composition; base64url decoding is a local helper (no shared exported decoder in v2 yet).
- Digit form follows the spec mapping exactly (values 1000–9191); no choice needed.
- 2026-12-15: Reviewed and merged into `develop` by the coordinator.
