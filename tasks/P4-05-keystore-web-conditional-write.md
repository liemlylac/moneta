---
id: P4-05
title: keystore-web: atomic conditional write in KeyValueStore
phase: 4
status: done
size: S
risk: medium
tier: B
human_review: optional
depends_on: [P4-01]
allowed_paths:
  - packages/keystore-web/src/idb-store.ts
  - packages/keystore-web/src/memory-store.ts
  - packages/keystore-web/test/replace.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/keystore-web --fail-if-no-match exec vitest run test/replace.test.ts --passWithNoTests=false
  - pnpm -F @moneta/keystore-web --fail-if-no-match test
  - pnpm -F @moneta/keystore-web --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 200
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P4-05-keystore-web-conditional-write
attempts: 0
---

## Goal

`KeyValueStore` (P4-01) can create atomically but cannot replace conditionally. The pickle vault
(P4-03) needs a compare-and-set so a stale tab cannot overwrite newer keys.

## Context

Read before starting:

- `packages/keystore-web/src/idb-store.ts`, `memory-store.ts`, tests (P4-01)
- Verify IndexedDB transaction and error behaviour against MDN or the IndexedDB spec

## Requirements

1. `replace(key, value, matches: (current: StoredValue | undefined) => boolean): Promise<boolean>`:
   reads and writes in one `readwrite` transaction; writes only when `matches` returns `true`.
   `matches` is synchronous; if it throws, the transaction aborts and the call rejects with that error.
2. The memory twin has the same semantics.
3. Run-time guard for values that bypass the types, on every write of both stores: bytes only as
   `Uint8Array` (a `DataView`, another typed array or an `ArrayBuffer` is a `TypeError`; today a
   `DataView` is stored empty), and no bytes or `CryptoKey` nested inside a JSON value.

## Acceptance criteria

- [x] Both stores: match writes and returns `true`; no match writes nothing and returns `false`
- [x] Two IndexedDB connections replacing the same expected value concurrently: exactly one `true`
- [x] Each refused value of requirement 3 rejects and leaves the stored value unchanged
- [x] A throwing predicate and a failed write reject and leave the old value
- [x] `pnpm -F @moneta/keystore-web --fail-if-no-match test` passes (all P4-01 tests included)
- [x] Every export of this ticket has a test, failure paths included
- [x] `scripts/ai/gate.sh tasks/P4-05-keystore-web-conditional-write.md` passes

## Out of scope

- The vault (P4-03), the key store (P4-02)

## Open questions

_None._

## Log

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Created for review findings 5 and 9 (the P4-01 branch already exists, so its ticket is not edited).

### 2026-12-22 — Claude Opus 5.6 — Planner

Requirement 3 added from the P4-01 round-2 review.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Added `replace` and the value guard. A listener exception aborts with a generic `AbortError`
(IndexedDB §5.9), so the error is caught, the transaction aborted and the call rejects with it.
Own readings: any non-plain object (`Map`, `Set`, `Blob`, class instance) is refused since it can
hide bytes or keys; only a literal `true` writes (an async predicate writes nothing); the value is
snapshotted and checked at call time, even on no match. 23 mutations of `replace.test.ts` killed.

### 2026-12-22 — Claude Sonnet 5.6 — Reviewer

APPROVE at `3ec2b0e`; orchestrator confirmed. 15/15 mutants killed; the P4-02 key store works on top.
Follow-ups in P4-03 (durability, `pickle_key` re-created mid-save); edge case EC-175.
