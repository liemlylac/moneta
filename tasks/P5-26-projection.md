---
id: P5-26
title: Project verified changes through a disposable view port
phase: 5
status: done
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
max_diff_lines: 600
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P5-26-projection
attempts: 1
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

- [x] Use signed inputs through readPayload and a committed mirror.
- [x] Hidden and rejected items leave no searchable text, an edit replaces one entry, a verified deletion removes it and two spaces stay isolated.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-26-projection.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.

### 2026-12-23 — claude-sonnet-5-6 — Executor

`sync/projection.ts`: `DerivedStore`, `MemoryDerivedStore`, `createProjector` (publish after each
mirror commit), `entriesOf`, `marksOf`, `timeWarnings`; not exported. Every other gate step passes.
Mutants checked by hand: all killed but the copy of `records` in `applyVerified` (equivalent, as all
input is validated before it).

Readings:

- A row stays while a newer winner is unreadable (`hidden`, `newer_format`, `pending_key`,
  `superseded`, `skipped`): D18 hidden edits are invisible, and dropping the row would count the
  adjustment without its base. Its text stays searchable. Revisit if: replaced must mean any newer copy.
- A row goes when its own copy stops being verified, a newer verified winner replaces it (deletion
  included, published or not) or its winner is gone.
- `newerFormat` (W23) and `pendingGaps` (`pending_key` winners and `deferred`) are separate.
- `linked_chat`, keyring and personal kinds get no row. Members come in the batch from replay.
- The W13 server hint is `updatedAt`. No `search` read: P5-37 owns FTS.
- `applyVerified` never builds a space. After `not_built` or a failed publish, rebuild (P5-27).

For P5-27: `replaceSpace` must restore stale rows from the prior verified copies in `evidence`, and
must not race a publish. A publish reads the whole space (mirror and view); revisit for SQLite.

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Small, process only → A: `max_diff_lines` 600. The source is 197 lines; the rest is tests. Revisit if: the
reviewer finds the diff too large.

### 2026-12-24 — claude-sonnet-5-6 — Executor (fix round)

Merged develop: `ViewEntry` drops `balance_adjustment` (removed by P1b-40). Changed reading, replaces
the first bullet above: a `hidden` winner now removes the row (spaces.md § Snapshot selection, K's
view: the snapshot already counts the record, so the old copy would count twice and stay searchable).
`newer_format`, `pending_key`, `superseded` and `skipped` newer winners keep it. Both new assertions
fail with the old rule. Gate passes.

### 2026-12-24 — Claude Opus 5.6 (orchestrator) — Reviewer: APPROVE (5a840bc)

Stand-in for Codex, same vendor, allowed by the human for now. Fix round confirmed: a hidden winner removes the older readable row, so the snapshot and the row are never both counted; the balance_adjustment kind is gone. The rest was checked in the first round.
