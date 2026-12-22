---
id: P5-56
title: Create linked spaces and invite with controlled history
phase: 5′
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-21, P5-29, P5-35, P5-55, P2b-13, P5-82, P5-86, P2b-05a]
allowed_paths:
  - packages/sync-core/src/client/wallet.ts
  - packages/sync-core/test/wallet.test.ts
  - packages/sync-core/test/e2e/wallet.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/wallet.test.ts && test -s packages/sync-core/test/e2e/wallet.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/wallet.test.ts test/e2e/wallet.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Create linked spaces and invite with controlled history.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/crypto-spec.md` § Genesis and Epoch transitions
- `docs/spaces.md` § Spaces and Chat
- `docs/spaces.md` § Wallet payloads and History visibility
- `docs/client-api.md` § Spaces, Users and Contacts
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-21`, `P5-29`, `P5-35`, `P5-55`, `P2b-13` before starting.

## Requirements

1. Implement createWallet, addTransaction, invite and upgradeHistory over the writer.
2. Use client UUIDv7, paired ledger and chat genesis pushes and verified recipients.
3. Default to from-join, use buildLinkedTransitions and buildOpeningSnapshot, enforce caps before publishing.
4. Allow all via verified key shares only.
5. Persist unfinished linked operations for retry.
6. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
7. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
8. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
9. Pin the kind of each created space before publishing it. `createWallet` writes `linked_chat` and `invite` mirrors the add and re-writes the link through P5-82; never use `parentSpaceId`.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Exercise accepted contact, failed seal, cap overflow, linked partial failure, two history choices and signed pre-join edit.
- [ ] After join only full-history readers can open old records and both balances agree.
- [ ] A created wallet has a trusted `linked_chat`; a from-join joiner resolves it.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-56-wallet.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.

### 2026-12-22 — Claude — Planner (review round 1)

Finding 1: depends on the linked_chat ticket and on P2b-05a.
