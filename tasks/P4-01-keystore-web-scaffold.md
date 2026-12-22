---
id: P4-01
title: packages/keystore-web scaffold and IndexedDB key-value store
phase: 4
status: done
size: S
risk: medium
tier: B
human_review: optional
depends_on: []
allowed_paths:
  - packages/keystore-web/package.json
  - packages/keystore-web/tsconfig.json
  - packages/keystore-web/vitest.config.ts
  - packages/keystore-web/README.md
  - packages/keystore-web/src/index.ts
  - packages/keystore-web/src/idb-store.ts
  - packages/keystore-web/src/memory-store.ts
  - packages/keystore-web/src/testing.ts
  - packages/keystore-web/test/idb-store.test.ts
  - packages/keystore-web/test/memory-store.test.ts
  - pnpm-lock.yaml
allow_protected: []
verify:
  - pnpm install --frozen-lockfile=false
  - pnpm -F @moneta/keystore-web exec vitest run test/idb-store.test.ts test/memory-store.test.ts --passWithNoTests=false
  - pnpm -F @moneta/keystore-web typecheck
  - pnpm lint
max_diff_lines: 450
roadmap: []
claimed_by: codex
branch: task/P4-01-keystore-web-scaffold
attempts: 2
---

## Goal

A new workspace package `@moneta/keystore-web` with the small IndexedDB layer the web key store
needs: a typed key-value store that can hold `CryptoKey` objects (non-extractable keys survive
only as structured clones) and plain bytes, plus an in-memory twin for tests.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #2 (`packages/keystore-*` may call platform crypto only to implement `DeviceKeyStore`), #17 (web never persists decrypted data; keys at rest only wrapped), #3
- `docs/crypto-spec.md` § Device key store (the `keystore-web` row), § Keys at rest on the client
- `packages/sync-core/package.json`, `packages/crypto/package.json` — package shape (`main`/`types` point at `src/index.ts`)
- Research first: compare small IndexedDB wrappers (`idb`, `idb-keyval`) against hand-written
  code, and `fake-indexeddb` for tests; pick one (licence compatible) and record why in the Log.

## Requirements

1. `package.json`: `@moneta/keystore-web`, private, `type: module`, scripts `test`, `typecheck`;
   dependencies `@moneta/crypto` (`workspace:*`); dev dependencies as chosen (for example
   `fake-indexeddb`). `tsconfig.json` extends the base with `lib: ["ES2022", "DOM"]`.
2. `KeyValueStore` interface: `get<T>(key)`, `put(key, value)`, `putIfAbsent(key, value)`
   (resolves `true` when it stored the value, `false` when the key already existed; atomic: in
   IndexedDB one `readwrite` transaction using `add()`, so two tabs racing end with exactly one
   winner), `delete(key)`, `clear()`; `openIdbStore({ dbName, storeName? })` implements it over
   IndexedDB. `src/memory-store.ts` holds `createMemoryStore()`, a Map-backed twin for tests with
   the same semantics (including `putIfAbsent`). It is exported only through the package's
   `./testing` subpath (`src/testing.ts`, wired in `package.json` `exports`), never from
   `src/index.ts`, so it is not part of the production API.
3. A failure to open IndexedDB (private mode, blocked upgrade) throws `KeyStoreUnavailableError`
   with a stable `code`; no silent fallback to memory (a device key that vanishes on reload is a
   security bug, not a convenience).
4. `README.md`: what the package is, that it holds only wrapped or non-extractable material.

## Acceptance criteria

- [x] Put/get/delete/clear round trip for bytes and for a non-extractable `CryptoKey` (get returns a
      usable key that cannot be exported — assert `exportKey` rejects). If `fake-indexeddb` cannot
      clone a `CryptoKey` in the test environment, the Log records the exact failure and the test
      keeps the key by reference in the memory twin only; persistence of a real `CryptoKey` across
      a reload is then proved by the real-browser run in P4-04, not here
- [x] `putIfAbsent` race: two parallel calls on one key, exactly one returns `true`, and the stored
      value is the winner's (both stores)
- [x] Two stores with different `dbName` are isolated; data survives closing and reopening the store
- [x] `createMemoryStore` is importable from `@moneta/keystore-web/testing` and absent from the main entry (export-surface test)
- [x] Open failure throws `KeyStoreUnavailableError` with the `code`, and nothing is written to memory instead
- [x] No `console.*`; no decrypted data is ever stored by this layer (types accept only `Uint8Array | CryptoKey | JsonValue`)
- [x] `scripts/ai/gate.sh tasks/P4-01-keystore-web-scaffold.md` passes

## Out of scope

- The `DeviceKeyStore` implementation (P4-02), pickle key handling (P4-03)
- `keystore-expo`, `keystore-desktop`, device-run tests (P4-04, deferred)

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 4 (software only; hardware deferred by the human on 2026-12-22).

### 2026-12-22 — Claude — Planner (review round 1)

Added the `memory-store` and `testing` files to the allowed paths, `putIfAbsent` for cross-tab races, and replaced the dangling P4-02 note with a defined fallback.

### 2026-12-22 — Executor — Blocked

Implemented the IndexedDB store and testing-only memory twin. Both clone values.
Each database uses one fixed store name. Review transaction completion and duplicate
handling across connections. Non-extractable keys survived simulated reopen.

Compared [idb](https://github.com/jakearchibald/idb) (ISC, typed promises and upgrade
callbacks) and [idb-keyval](https://github.com/jakearchibald/idb-keyval) (Apache-2.0,
compact API with atomic update). Native IndexedDB gives direct control over blocked
opens, add conflicts and commit completion without a runtime dependency.
[fake-indexeddb](https://github.com/dumbmatter/fakeIndexedDB) (Apache-2.0) provides
structured cloning and transactions in tests. Browser validation remains in P4-04.

Gate attempt 1 failed workspace lint. All 14 package tests and package typecheck
passed. Turbo replayed cached crypto checks. Direct crypto typecheck reported
TS2307 for @noble/curves, @noble/hashes, @noble/ciphers and uuid. Stopped per
missing-dependency instruction. Restore workspace dependencies before retrying.

### 2026-12-22 — Orchestrator

The missing dependencies were an incomplete worktree install, not a ticket problem. After
`pnpm install --ignore-scripts` the full gate passed against `task/plan-3a-3b-keystore-web`
(attempt 2, no code change). Status set to `review`.

### 2026-12-22 — Claude — Executor (review findings 1-4)

Both stores copy byte views and refuse extractable secret/private keys; `StoredValue` bars nesting.
Added tests, 14/14 mutations detected; compacted this ticket's tests for `max_diff_lines`.

### 2026-12-22 — Claude Sonnet 5.6 — Reviewer

Round 1 CHANGES REQUESTED at `25477b9` (byte views persisted their whole backing buffer; extractable
keys accepted; transaction failures untested). Round 2 APPROVE at `a37b964`, 18/18 mutants killed;
orchestrator confirmed. Follow-up in P4-05: run-time guard for values that bypass the types.
