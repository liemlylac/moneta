---
id: P4-02
title: WebKeyStore: DeviceKeyStore over non-extractable WebCrypto P-256 and an AES-GCM wrap key
phase: 4
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P4-01]
allowed_paths:
  - packages/keystore-web/src/web-keystore.ts
  - packages/keystore-web/src/index.ts
  - packages/keystore-web/test/web-keystore.test.ts
  - packages/keystore-web/src/idb-store.ts
  - packages/keystore-web/src/memory-store.ts
  - packages/keystore-web/src/testing.ts
  - packages/keystore-web/test/idb-store.test.ts
  - packages/keystore-web/test/memory-store.test.ts
allow_protected:
  - packages/keystore-web/test/idb-store.test.ts
  - packages/keystore-web/test/memory-store.test.ts
verify:
  - pnpm -F @moneta/keystore-web --fail-if-no-match exec vitest run test/web-keystore.test.ts --passWithNoTests=false
  - pnpm -F @moneta/keystore-web --fail-if-no-match test
  - pnpm -F @moneta/keystore-web --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 850
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P4-02-keystore-web-device-keystore
attempts: 0
---

## Goal

`WebKeyStore implements DeviceKeyStore` for browsers: a non-extractable ECDSA P-256 signing key
(DSK) and a non-extractable AES-GCM wrap key (HWK), both persisted in IndexedDB as `CryptoKey`
objects, `securityLevel()` = `software`.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #2 (this package is the stated exception), #3, #12, #17
- `docs/crypto-spec.md` § Key hierarchy (DSK, HWK), § Device key store (interface and the `keystore-web` row), § Keys at rest on the client, § Field types (`es256` = raw 64-byte `r ‖ s`; high `s` accepted), § Encodings (version markers)
- `packages/crypto/src/device-keystore.ts` — `DeviceKeyStore`, `PublicKeyJwk`, `KeyStoreError`, `jwkFromPublicKey`, `verifyEs256`
- `packages/crypto/src/testing/memory-keystore.ts` and `packages/crypto/test/device-keystore.test.ts` — the behaviours this implementation must match
- `packages/keystore-web/src/idb-store.ts` (P4-01)
- `docs/sync-protocol.md` § Client storage (logout wipes everything)
- Verify against MDN / the WebCrypto spec (do not rely on memory): ECDSA output is IEEE P1363 raw
  `r ‖ s`; `generateKey` with `extractable: false` still allows `exportKey('jwk')` of the public key
  through the key pair's `publicKey` (always extractable); AES-GCM IV is 12 bytes and must never repeat.

## Requirements

1. `WebKeyStore.open({ store: KeyValueStore })`: loads an existing signing key pair and wrap key
   from the store; creates the wrap key (AES-GCM 256, `extractable: false`, usages `encrypt`,
   `decrypt`) if absent, through `putIfAbsent` and then a re-read, so two tabs (or two `open()`
   calls) racing on an empty store end with one wrap key, the winner's. `generateSigningKey()`
   creates a P-256 pair with the private key non-extractable (`sign` only), stores it with
   `putIfAbsent`, returns the public JWK; it refuses to overwrite an existing key
   (`KeyStoreError`) so a device never silently changes identity. This is deliberately stricter
   than `MemoryKeyStore`, whose `generateSigningKey()` replaces the key (a test double has no
   identity to protect); the Log records that difference.
2. `sign(data)` = ECDSA/SHA-256 → 64 raw bytes; `publicKey()` returns the stored public JWK
   reduced to exactly `{ kty, crv, x, y }` (WebCrypto adds `key_ops`, `ext` and sometimes `alg`;
   they are stripped so the value equals the `PublicKeyJwk` type and `MemoryKeyStore`'s);
   both throw `KeyStoreError` before a key exists (same as `MemoryKeyStore`).
3. `wrap(plain)` = `0x02 ‖ iv(12) ‖ AES-GCM(plain)` with a fresh random IV per call and AAD
   `"moneta:hwk:v2"`; `unwrap` rejects a wrong version byte, a short blob, a tampered blob and
   a blob wrapped by another wrap key, all with `KeyStoreError` (never a bare `DOMException`).
4. `securityLevel()` returns `'software'`.
5. No private key bytes are reachable: `exportKey` of the private signing key and of the wrap key
   rejects; the instance has no property exposing them.
6. Platform crypto is used only through `globalThis.crypto.subtle`, plus
   `globalThis.crypto.getRandomValues` (the platform CSPRNG) for the wrap IVs; `Math.random` is not
   used.
7. `wipe()`: logout wipes everything, device keys included (`docs/sync-protocol.md` § Client
   storage). It clears the whole keystore store (`store.clear()`: signing key, wrap key and every
   record kept there, the pickle included); afterwards this instance throws `KeyStoreError` from
   `sign`, `publicKey`, `wrap` and `unwrap`, and a failed clear rejects, never resolves.

## Acceptance criteria

- [x] Signature verifies with `verifyEs256(publicKeyFromJwk(jwk), data, sig)` from `@moneta/crypto`, is 64 bytes, and does not verify for other data
- [x] After closing and reopening the store, `publicKey()` is unchanged and an old `wrap` output still `unwrap`s
- [x] After `wipe()`, close and reopen: `publicKey()` throws, an old `wrap` output does not `unwrap`,
      no earlier record is readable and `generateSigningKey()` returns a different key; the old
      instance throws; a failing `clear` rejects
- [x] `generateSigningKey()` twice rejects the second call and leaves the first key intact; two
      parallel calls on an empty store: one resolves, one rejects, one key remains
- [x] `publicKey()` has exactly the keys `kty`, `crv`, `x`, `y`
- [x] `unwrap` failure paths above; two `wrap` calls of the same plaintext differ (IV)
- [x] `crypto.subtle.exportKey('pkcs8', …)` and `('raw', …)` reject for the stored private and wrap keys
- [x] Ordering under concurrency: two parallel `open()` calls on an empty store end with one wrap key (no lost-key race)
- [x] Every function, class and schema this ticket exports has a unit test, failure paths included
- [x] `scripts/ai/gate.sh tasks/P4-02-keystore-web-device-keystore.md` passes

## Out of scope

- Real-browser and hardware verification (P4-04), biometric unlock, `keystore-expo`, `keystore-desktop`
- Changing `DeviceKeyStore` or any file in `packages/crypto`

## Open questions

_None._

## Decisions

- The HWK wrap blob format is not in `docs/crypto-spec.md` (the version-marker table covers
  `backup_blob`, `escrow_blob` and pickles, not device-local HWK wraps). This ticket uses
  `0x02 ‖ iv ‖ ciphertext` with AAD label `moneta:hwk:v2` to follow the same leading-byte rule.
  Option B: a spec ticket defines it first and `keystore-expo` / `keystore-desktop` share the
  format. Blobs never leave the device, so a later change only needs a read-old-format path.
  Planner default (recorded in `tasks/QUESTIONS.md`, plan-3): the format above.
- Revisit if: the human wants the format in `docs/crypto-spec.md` before `keystore-expo` is built.

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 4 (software only). Tier A / human review: key storage and the
`DeviceKeyStore` contract.

### 2026-12-22 — Claude — Planner (review round 1)

Cross-tab race handled with `putIfAbsent`; the public JWK is stripped to the four members of `PublicKeyJwk`; the stricter overwrite rule versus `MemoryKeyStore` is stated. The ROADMAP Phase 4 box stays with P4-04, the last ticket of that group.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 13: explicit `wipe()` with a reopen test (EC-130 closed); `crypto.getRandomValues` allowed
for wrap IVs. Finding 9 applied.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Added `WebKeyStore`; 31 mutations of the source were each caught, then restored. No real browser was run (P4-04). MDN read: ECDSA output is raw `r ‖ s`, a pair's public key is always extractable, AES-GCM IV is 96-bit and unique per key. Own readings (please check):

- Records: `hwk`, `dsk-private:<x>`, `dsk-public` (JWK). `putIfAbsent` of `dsk-public` is the single commit between racing tabs; the loser deletes its private key, a crash in between leaves a harmless orphan that `wipe()` removes.
- Keys are not cached: each call reads the store (this is the re-read after `putIfAbsent`), so a wipe in one tab stops the others. A tab left open across wipe plus new login uses the new keys: the app must reload tabs on logout.
- `wipe()` marks the instance dead before `clear()`, so a generation in flight cannot write afterwards; if `clear` fails it rejects, the instance stays unusable and `wipe()` can be retried. `generateSigningKey()` also throws after a wipe. `open()` does not validate existing records, so a damaged store can still be wiped; damage throws `KeyStoreError` on use and never regenerates. Store errors pass through unchanged. The public JWK comes from `exportKey('raw')` through `jwkFromPublicKey`, so it has only `kty, crv, x, y`. Unlike `MemoryKeyStore`, a second `generateSigningKey()` rejects instead of replacing the key.

### 2026-12-22 — Claude Opus 5.6 — Planner (after review of 824713c)

CHANGES REQUESTED, four findings accepted. Direction (small decision, no stored data exists yet):

- Each opened store has a **generation**: a random id record created with `putIfAbsent` at `open()`.
  An instance is bound to the generation it opened; every operation throws `KeyStoreError` once the
  stored generation differs or is gone, even when valid replacement keys exist.
- The check and the write must be one atomic step. The `KeyValueStore` contract is therefore
  extended here (scope widened to the store files and their tests; existing cases may only be added
  to, not changed): a guarded clear, and a guarded write of several records in one transaction.
- `wipe()` clears only the instance's own generation. When that generation is already gone it
  resolves without touching the store: what it had to erase no longer exists.
- The key pair is committed in one transaction, and a stored private key that does not match the
  stored public key is a `KeyStoreError`, never a signature.

### 2026-12-22 — Claude Sonnet 5.6 — Executor (findings 1-4)

Added `putAllIfAbsent(absent, records, guard?)` and `clearIf(guard)` to both stores. `open()` writes `generation` and `hwk` in one transaction; the key pair (`dsk-private`, fixed name, and `dsk-public`) is one more, guarded by the generation. Reads check the generation after the value; `sign` and `publicKey` verify a signature against the stored public key. Each fix, removed in turn, fails a test. No real browser (P4-04). Own readings (please check):

- Requirements 1 and 7 are superseded in wording: one guarded write instead of `putIfAbsent`, `clearIf` instead of `store.clear()`; the key pair is read on use, not at `open()` (finding 5), so a damaged pair opens and can be wiped. A non-string `generation` makes `open()` throw: clearing such a store is the app's job through `store.clear()`.
- `publicKey()` signs a fixed probe (never returned), so a mismatched pair fails there too; non-canonical coordinates are refused.
- Not covered: other writers of the store (P4-03 pickle) are not bound to the generation, so a stale tab can still `put` after a logout.
