---
id: P5-35
title: Derive wallet balances and history updates
phase: 5
status: blocked
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-08, P5-26, P5-29, P5-34, P5-97, P5-101, P1b-40, P5-106, P5-108, P5-109]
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
claimed_by: codex
branch: task/P5-35-balances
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
3. For from-join include only the eligible snapshot and visible transactions; one authoritative winner per record id.
4. Compare the full-history total with a snapshot at the same cut and flag a mismatch; close EC-317 and EC-324.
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

_None. Answered in `tasks/QUESTIONS.md` § P5-35 contract questions; blocked until `P5-106`, `P5-108` and `P5-109` are done._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.

### 2026-12-24 — Claude Opus 5.6 — Planner (from the P1b-40 review)

Requirements 3 and 4 still name adjustments: follow the versioned snapshots of P1b-40 instead. Before this ticket starts, a
spec ticket settles EC-323 (which of two live snapshots an admin deletes). Close EC-317 and EC-324 here with tests.
The full-history reader that compares a snapshot and flags a mismatch has no function yet: write it here.

### 2026-12-31 — Codex — Executor

Contract check blocked before implementation. The current crypto snapshot primitives and sync
copy judgments do not expose all the verification/signing inputs required by the approved spec.
See Open questions for the three decisions and proposed dependency changes. No source or tests
changed, no acceptance boxes ticked, and no gate run. No commit.

### 2027-01-02 — Claude Sonnet 5.6 — Orchestrator

All three questions decided (option A with limits). Dependency tickets `P5-104` to `P5-109`.
