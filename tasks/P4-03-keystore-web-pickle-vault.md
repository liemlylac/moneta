---
id: P4-03
title: Web pickle-key vault: pickle_key wrapped by the device wrap key, stored in IndexedDB
phase: 4
status: todo
size: S
risk: high
tier: A
human_review: required
depends_on: [P4-02]
allowed_paths:
  - packages/keystore-web/src/pickle-vault.ts
  - packages/keystore-web/src/index.ts
  - packages/keystore-web/test/pickle-vault.test.ts
  - packages/crypto/src/index.ts
  - packages/crypto/test/pickle-export.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/keystore-web exec vitest run test/pickle-vault.test.ts --passWithNoTests=false
  - pnpm -F @moneta/crypto exec vitest run test/pickle-export.test.ts --passWithNoTests=false
  - pnpm -F @moneta/crypto test
  - pnpm -F @moneta/keystore-web typecheck
  - pnpm lint
max_diff_lines: 350
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

The web "keys at rest" path: a `PickleVault` that keeps the 32-byte `pickle_key` only in wrapped
form in IndexedDB and stores the pickle blob produced by `pickle()` from `@moneta/crypto`, so
no key is ever readable as raw bytes from storage and decrypted data is never persisted.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #2, #3, #17
- `docs/crypto-spec.md` § Keys at rest on the client (pickle layout, "Web: `pickle_key` is wrapped by a non-extractable WebCrypto AES-GCM key in IndexedDB"), § Encodings (stored AEAD blob, `0x02` marker)
- `packages/crypto/src/pickle.ts` — `pickle`, `unpickle`, `PickleOwner`, `PickledKeys`; today
  `packages/crypto/src/index.ts` does **not** re-export it, so `@moneta/crypto` consumers cannot
  import it
- `packages/crypto/test/index.test.ts` — the export-surface test (do not edit)
- `docs/sync-protocol.md` § Client storage (Web: pickled key store in IndexedDB/OPFS, logout wipes everything)
- `packages/keystore-web/src/*` (P4-01, P4-02)

## Requirements

0. `packages/crypto/src/index.ts`: add `export * from './pickle.js';` (this ticket may touch that
   one file; tier A and human review for that reason). Add `test/pickle-export.test.ts` asserting
   `pickle`, `unpickle`, `PickleError` and `PICKLE_VERSION` are exported from the package entry and
   round-trip through it. P3-21 also adds export lines to this file: merge the two tickets one
   after the other (a trivial rebase), never as simultaneous branches off the same base.
1. `PickleVault.create({ keyStore: DeviceKeyStore, store: KeyValueStore, randomKey })` where
   `randomKey(): Uint8Array` returns 32 random bytes and is injected (the app passes the one from
   `@moneta/crypto`; this package does not generate keys itself — see Decisions).
2. `save(keys, owner)`: gets or creates `pickle_key` — a new key is wrapped and stored with
   `putIfAbsent`, then the stored wrap is read back and unwrapped, so two tabs saving at once end
   with one `pickle_key` and both pickles decrypt under it — stores
   `pickle(pickle_key, keys, owner)` under another record; the raw `pickle_key` is zeroised after
   use. Two tabs saving different key sets is last-write-wins for the pickle (see
   `tasks/EDGE-CASES.md`).
3. `load(owner)`: unwraps `pickle_key`, calls `unpickle`; a missing record returns `undefined`; a
   wrong owner, a tampered pickle or a wrap that does not unwrap throws a typed `VaultError`
   (caller treats it as "log in again"), never partial data.
4. `wipe()` deletes both records (logout). Nothing else is persisted (INVARIANT #17).

## Acceptance criteria

- [ ] Round trip with a `WebKeyStore` and the in-memory store: `load` returns what `save` stored
- [ ] The raw `pickle_key` bytes never appear in any value written to the store (test scans all stored values, including serialised CryptoKey-free blobs)
- [ ] Wrong owner (`userId`, `serverName` or `deviceId` changed) fails; flipped byte in the pickle fails; a wrap blob from another device's key store fails
- [ ] `wipe()` then `load()` returns `undefined`; a second `save` creates a new `pickle_key`
- [ ] Two parallel first `save` calls on an empty store: one `pickle_key` remains and `load` succeeds
- [ ] `import { pickle, unpickle } from '@moneta/crypto'` works and `test/index.test.ts` still passes
- [ ] `scripts/ai/gate.sh tasks/P4-03-keystore-web-pickle-vault.md` passes

## Out of scope

- Desktop (OS keychain) vault, biometric unlock, OPFS, the local SQLite

## Open questions

_None._

## Decisions

- Random-key generation for `pickle_key` must go through `packages/crypto` (INVARIANT #2), which
  today exports `generateSpaceKey()` (32 random bytes) but no pickle-specific generator. This ticket
  injects `randomKey`. Option A: the app passes `generateSpaceKey`; option B: a small ticket adds
  `generatePickleKey()` to `packages/crypto`. Planner default (recorded in `tasks/QUESTIONS.md`,
  plan-3): inject `randomKey`.
- Revisit if: the human wants a dedicated `generatePickleKey()` in `packages/crypto`.

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 4 (software only).

### 2026-12-22 — Claude — Planner (review round 1)

Added the missing `pickle` re-export from `@moneta/crypto` (allowed path `packages/crypto/src/index.ts`, a new export test) and the two-tab `putIfAbsent` rule. Merge-order note with P3-21 recorded.
