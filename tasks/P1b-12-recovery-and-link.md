---
id: P1b-12
title: Backup blob under recovery key; device-link channel
phase: 1b
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-03, P1b-05]
allowed_paths:
  - packages/crypto/src/v2/recovery.ts
  - packages/crypto/src/v2/device-link.ts
  - packages/crypto/test/v2/recovery.test.ts
  - packages/crypto/test/v2/device-link.test.ts
  - packages/crypto/test/v2/e2e/recovery-and-link.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/recovery.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/recovery.test.ts
  - test -f packages/crypto/test/v2/device-link.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/device-link.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 500
roadmap:
  - Backup blob under recovery key; device-link channel (ephemeral X25519 + QR secret)
claimed_by: claude
branch: task/P1b-12-recovery-and-link
attempts: 2
---

## Goal

The two key-recovery paths that need no escrow: paper recovery key and QR device link.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `docs/crypto-spec.md` § Recovery (Device link, Recovery key)
- `packages/crypto/src/recovery.ts` (v1 BIP39 code to reuse)

## Requirements

1. BIP39 12-word recovery key; `backup_blob` encrypt/decrypt with the spec AAD.
2. Device link: QR payload, ephemeral X25519, channel key from HKDF over the shared secret and
   the QR secret; transfer `{UMK, UEK}` one way and `dsk_pub` the other.

## Acceptance criteria

- [x] Wrong recovery key fails to open the blob
- [x] A channel without the QR secret cannot decrypt the transfer (MITM test)
- [x] `scripts/ai/gate.sh tasks/P1b-12-recovery-and-link.md` passes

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

Built `v2/recovery.ts` (12-word key → entropy → `backup_key`; `backup_blob` = `0x02 ‖ nonce ‖ ct` over `lp(UMK, UEK)` with AAD `lp("moneta:backup-blob:v2", user_id, server_name)`) and `v2/device-link.ts` (QR type 0x01 encode/decode, `link_key` per § Encodings, `LinkChannel` with direction + per-direction counter in the AAD). Unit tests for every export incl. failure paths; e2e `test/v2/e2e/recovery-and-link.test.ts` (link → keys open an HPKE-sealed space key, dsk_pub → device cert; blank-device restore from the words). Added the e2e path to `allowed_paths`.

For review (spec gaps, narrowest choice taken):

1. Link message wire = `nonce (24) ‖ ct`; the counter is implicit (receiver expects the next one, so replay/reorder fail). `eph_pub_old` travels in clear next to the first old→new message; the inbox envelope is the caller's.
2. Link payloads are binary, not JSON: user keys = `lp(UMK seed, UEK secret)` (same as the backup plaintext), `dsk_pub` = raw 65 bytes; no `pad()`. The receiver rederives the public keys; checking the UMK against the pinned one stays with the caller.
3. The old device refuses a QR whose `server_name` differs from its own or whose `user_id`, when present, is another user.
4. Words are trimmed, lowercased and whitespace-collapsed before BIP39 decoding; only 12-word keys are accepted. `sealBackup`/`openBackup` take `backup_key`, so P1b-14 (escrow of the entropy) can reuse them.
5. The strict `lp` decoder `decodeFields` sits in `recovery.ts` because `encoding.ts` is outside `allowed_paths`; P1b-21 may move it.

- 2026-12-15: Reviewed and merged into `develop` by the coordinator.
