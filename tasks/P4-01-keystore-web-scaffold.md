---
id: P4-01
title: packages/keystore-web scaffold and IndexedDB key-value store
phase: 4
status: in-progress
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
attempts: 0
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

- [ ] Put/get/delete/clear round trip for bytes and for a non-extractable `CryptoKey` (get returns a
      usable key that cannot be exported — assert `exportKey` rejects). If `fake-indexeddb` cannot
      clone a `CryptoKey` in the test environment, the Log records the exact failure and the test
      keeps the key by reference in the memory twin only; persistence of a real `CryptoKey` across
      a reload is then proved by the real-browser run in P4-04, not here
- [ ] `putIfAbsent` race: two parallel calls on one key, exactly one returns `true`, and the stored
      value is the winner's (both stores)
- [ ] Two stores with different `dbName` are isolated; data survives closing and reopening the store
- [ ] `createMemoryStore` is importable from `@moneta/keystore-web/testing` and absent from the main entry (export-surface test)
- [ ] Open failure throws `KeyStoreUnavailableError` with the `code`, and nothing is written to memory instead
- [ ] No `console.*`; no decrypted data is ever stored by this layer (types accept only `Uint8Array | CryptoKey | JsonValue`)
- [ ] `scripts/ai/gate.sh tasks/P4-01-keystore-web-scaffold.md` passes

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
