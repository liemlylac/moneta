---
id: P5-26
title: Project verified changes through a disposable view port
phase: 5
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-14, P5-22]
allowed_paths:
  - packages/sync-core/src/sync/projection.ts
  - packages/sync-core/test/projection.test.ts
  - packages/sync-core/test/e2e/projection.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/projection.test.ts && test -s packages/sync-core/test/e2e/projection.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/projection.test.ts test/e2e/projection.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P5-26-projection
attempts: 0
---

## Goal

Project verified changes through a disposable view port.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § Client storage
- `docs/client-verification.md` § Record pipeline
- `docs/spaces.md` § Wallet payloads and History visibility
- `docs/spaces.md` § Spaces and Chat
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-14`, `P5-22` before starting.

## Requirements

1. Provide DerivedStore and a memory implementation with replaceSpace, applyVerified and read operations.
2. Consume committed verified changes only.
3. Index transactions, messages, metadata, members and balance inputs by space.
4. Mark stale data for W23 and pending gaps separately.
5. Remove on signed deletion, support atomic invalidation on failure.
6. Never compute the from-join cut here.
7. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
8. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
9. Flag W13 when sentAt differs from the server hint by more than ten minutes. Test the exact boundary and keep time hints out of conflict resolution.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Use signed inputs through readPayload and a committed mirror.
- [ ] Hidden and rejected items leave no searchable text, an edit replaces one entry, a verified deletion removes it and two spaces stay isolated.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-26-projection.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.
