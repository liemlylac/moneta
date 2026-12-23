---
id: P5-35
title: Derive wallet balances and history updates
phase: 5
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-08, P5-26, P5-29, P5-34, P1b-40]
allowed_paths:
  - packages/sync-core/src/sync/balances.ts
  - packages/sync-core/test/balances.test.ts
  - packages/sync-core/test/e2e/balances.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/balances.test.ts && test -s packages/sync-core/test/e2e/balances.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/balances.test.ts test/e2e/balances.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Derive wallet balances and history updates.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/spaces.md` § Wallet payloads and History visibility
- `docs/crypto-spec.md` § Keyring and epochs, Replay and Concurrent transitions
- `docs/crypto-spec.md` § Records and Record kinds
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-08`, `P5-26`, `P5-29`, `P5-34` before starting.

## Requirements

1. Implement walletView from verified records using the approved admission cut, acceptOpeningSnapshot and balanceOf.
2. For full history count transactions once.
3. For from-join include only eligible snapshot, visible transactions and adjustments.
4. Use buildEdit and editKeyClass for edits and deletions with an atomic hidden-version plus adjustment intent.
5. Enforce caps and signed config, missing HK is a failure.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Compare full and restricted readers through join, currency change, edit, delete, duplicate delivery, multiple snapshots, partial delivery and upgrade.
- [ ] No pre-join date or plaintext leaks and totals use integer arithmetic.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-35-balances.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.
