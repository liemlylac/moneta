---
id: P1b-12
title: Backup blob under recovery key; device-link channel
phase: 1b
status: todo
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
claimed_by:
branch:
attempts: 0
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

- [ ] Wrong recovery key fails to open the blob
- [ ] A channel without the QR secret cannot decrypt the transfer (MITM test)
- [ ] `scripts/ai/gate.sh tasks/P1b-12-recovery-and-link.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).
