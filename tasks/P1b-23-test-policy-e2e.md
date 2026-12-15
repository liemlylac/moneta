---
id: P1b-23
title: Test policy (unit + e2e for every feature) and the first v2 e2e flow
phase: 1b
status: done
size: M
risk: low
tier: A
human_review: optional
depends_on: [P1b-05, P1b-06, P1b-15, P1b-16]
allowed_paths:
  - docs/ai-workflow.md
  - tasks/_TEMPLATE.md
  - ROADMAP.md
  - packages/crypto/test/v2/encoding.test.ts
  - packages/crypto/test/v2/e2e/identity-and-keys.test.ts
allow_protected:
  - docs/ai-workflow.md
  - tasks/_TEMPLATE.md
verify:
  - test -f packages/crypto/test/v2/e2e/identity-and-keys.test.ts
  - pnpm -F @moneta/crypto test
max_diff_lines: 400
roadmap: []
claimed_by: claude
branch: task/P1b-23-test-policy-e2e
attempts: 1
---

## Goal

Every feature, however small, ships unit tests for what it exports, and every flow that chains
modules has an end-to-end test (the human's request of 2026-12-15). Start the e2e suite with the v2
modules done so far.

## Context

- `docs/ai-workflow.md` § Planner protocol (Definition of Ready)
- `packages/crypto/src/v2/*` (P1b-03 … P1b-16)

## Requirements

1. Definition of Ready and the ticket template require unit tests per new export and an e2e test
   update for any feature that chains modules.
2. `test/v2/e2e/identity-and-keys.test.ts`: two users, their devices, pinning, sealing a space key
   only to a pinned UEK, opening it, using the epoch key, pickling, DPoP and SSO nonce bound to the
   device key; plus the "server swaps a key" case.
3. Unit tests for exports that lost theirs (`text`).
4. ROADMAP notes the e2e suites: crypto-level now, `apps/cli` against a server from Phase 5′.

## Acceptance criteria

- [x] The e2e test passes and fails if any step is broken (each step asserts its output)
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-23-test-policy-e2e.md` passes

## Log

### 2026-12-15 — Claude — Executor

- Definition of Ready and `tasks/_TEMPLATE.md` now require unit tests for every new export (failure paths included) and an e2e update for any step added to a cross-module flow.
- `test/v2/e2e/identity-and-keys.test.ts`: Bob registers two devices; Alice pins Bob, checks device certs and the QR fingerprint, seals epoch 0 only to a UEK bound to the pinned UMK (INVARIANT #13); Bob opens it, reads Alice's AEAD message, pickles for one device, signs DPoP with the key in his cert, and an SSO nonce binds to it. Hostile cases: swapped UMK, swapped UEK, forged device cert.
- `test/v2/encoding.test.ts` restores the `text` unit tests dropped from P1b-03 to fit its size cap.
- ROADMAP: ticked the finished 1b items; added the e2e suite line. Merged into `develop`.
