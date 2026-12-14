---
id: P1b-07
title: Signed, versioned records and the verification chain
phase: 1b
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-05]
allowed_paths:
  - packages/crypto/src/v2/records.ts
  - packages/crypto/test/v2/records.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/records.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/records.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 500
roadmap:
  - Signed, versioned records (D4) + verification chain record → device cert → UMK
claimed_by:
branch:
attempts: 0
---

## Goal

Encrypt, sign and verify records (D4): the format every space record uses.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `docs/crypto-spec.md` § Records, § Envelope, and the withholding decision from P1b-01
- `packages/crypto/src/records.ts` (v1, for padding)

## Requirements

1. `encryptRecord` builds `inner`, the AAD, pads to 256, encrypts, signs with `DeviceKeyStore`.
2. `verifyRecord` checks in order: signature → device cert → author UMK (pinned/verified,
   passed in) → write rights at that epoch (passed in) → AEAD. Each failure is a typed error.
3. A rollback guard helper: given the highest held version, reject a lower one.

## Acceptance criteria

- [ ] Each step of the chain has a test where only that step fails, with its own error
- [ ] Swapping ciphertexts between two records fails (AAD)
- [ ] A lower version than the held one is rejected
- [ ] `scripts/ai/gate.sh tasks/P1b-07-signed-records.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).
