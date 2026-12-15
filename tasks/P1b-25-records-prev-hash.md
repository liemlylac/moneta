---
id: P1b-25
title: prev_hash in signed records, record_hash and the chain check
phase: 1b
status: done
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-07, P1b-24]
allowed_paths:
  - packages/crypto/src/v2/records.ts
  - packages/crypto/test/v2/records.test.ts
  - packages/crypto/test/v2/e2e/signed-records.test.ts
  - packages/crypto/test/v2/records-chain.test.ts
  - packages/crypto/test/v2/e2e/device-chain.test.ts
allow_protected:
  - packages/crypto/test/v2/records.test.ts
  - packages/crypto/test/v2/e2e/signed-records.test.ts
verify:
  - test -f packages/crypto/test/v2/records-chain.test.ts
  - pnpm -F @moneta/crypto test
max_diff_lines: 350
roadmap: []
claimed_by: claude
branch: task/P1b-25-records-prev-hash
attempts: 1
---

## Goal

Records carry `prev_hash` in the AAD, so each device's writes in a space form a hash chain
(P1b-24), and readers can check a link and detect equivocation.

## Context

- `docs/crypto-spec.md` § Records, § Integrity rule 3 (chain), rule 8
- `packages/crypto/src/v2/records.ts` (P1b-07)

## Requirements

1. `RecordHeader.prevHash` (32 bytes), last field of the AAD; zeros required at `devSeq = 1`.
2. `recordHash(header, nonce, ciphertextHash)` = SHA-256 of the signed input (works for stubs);
   `GENESIS_PREV_HASH`.
3. `checkChainLink(prev, next)`: same space and device, consecutive `devSeq`, `next.prevHash ==
recordHash(prev)`; otherwise `RecordError('equivocation')`.
4. P1b-07 test fixtures gain `prevHash` (allowed above: the AAD changed by spec P1b-24).

## Acceptance criteria

- [x] Changing `prevHash` changes the AAD and breaks the signature
- [x] A 3-record chain verifies; a fork (two records at the same `devSeq`) and a broken link fail
- [x] Unit tests for every new export; e2e chain flow
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-25-records-prev-hash.md` passes

## Log

### 2026-12-15 — Claude — Executor

- `records.ts`: `RecordHeader.prevHash` is the last AAD field (zeros required at `devSeq = 1`); `GENESIS_PREV_HASH`; `recordHash(header, nonce, ciphertextHash)` (works for stubs); `chainLinkOf`; `checkChainLink` throws `RecordError('equivocation')`.
- P1b-07 fixtures gained `prevHash`; new `records-chain.test.ts` (unit) and `e2e/device-chain.test.ts` (a device's chain verifies; a forked record 2 is caught when the real record 3 arrives). Gate attempts: 3 (lint, then formatting of this ticket). Merged into `develop`.
