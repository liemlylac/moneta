---
id: P3-11
title: Sync group — atomic wallet key rotation
phase: 3
status: done
size: L
risk: high
tier: A
human_review: required
depends_on: [P3-10]
allowed_paths:
  - apps/api/src/sync/*
  - apps/api/test/sync/*
  - apps/api/test/helpers/*
allow_protected: []
verify:
  - docker compose up -d
  - pnpm -F @moneta/api test -- sync
max_diff_lines: 500
roadmap:
  - '`POST /wallets/:id/rotate` — accepts the re-encrypted record batch + new wrappedKeys, runs in a single transaction'
claimed_by:
branch:
attempts: 0
---

## Goal

Revoking a member is safe: the wallet moves to `key_version + 1` with every record re-encrypted
and re-wrapped for the remaining members, all-or-nothing.

## Context

- `docs/crypto-spec.md` § Wallet keys → "Key rotation"
- `packages/crypto/src/wallet.ts` — `rotateWalletKey`
- `packages/crypto/test/scenario.test.ts` — the revoke scenario

## Requirements

1. `POST /wallets/:id/rotate { fromKeyVersion, records: Envelope[], members: [{ userId, wrappedKey }] }`
   — owner only.
2. Single transaction, wallet row locked: `fromKeyVersion` must equal current (else 409);
   `records` must cover **every** non-purged record in the wallet (same id set) else 422;
   every record must carry `fromKeyVersion + 1`; `members` must equal current members exactly.
3. Writes: replace ciphertext/nonce/key_version of all records with fresh seqs; update every
   `wallet_members.wrapped_key` + `key_version`; bump `wallets.key_version`.
4. Large wallets: accept up to 50k records; stream/validate without loading payload bodies into logs.

## Acceptance criteria

- [ ] Test (crypto end to end): A shares with B and C, removes C (P3-09), rotates with
      `rotateWalletKey`; B decrypts all records with the new key; C's old key fails on new records
- [ ] Test: a missing record id → 422 and nothing changed (assert key_version and one ciphertext)
- [ ] Test: two concurrent rotations → exactly one succeeds
- [ ] `scripts/ai/gate.sh tasks/P3-11-wallet-key-rotation.md` passes

## Out of scope

- Re-wrapping attachment file keys (they live inside the record payload, so re-encrypting the
  record already covers it).

## Open questions

_None._

## Log

### 2026-12-09 — Claude — Planner

Created.

### 2026-12-13 — Claude — Planner

Superseded by ROADMAP v2 (design adopted 2026-12-09). Not started; re-planned as new
Phase 3 tickets once Phase 1b and 2b are done. Do not execute this ticket.
