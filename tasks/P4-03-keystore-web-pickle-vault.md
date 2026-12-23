---
id: P4-03
title: Web pickle-key vault: pickle_key wrapped by the device wrap key, stored in IndexedDB
phase: 4
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P4-02, P4-05, P3-21, P5-08]
allowed_paths:
  - packages/keystore-web/src/idb-store.ts
  - packages/keystore-web/src/memory-store.ts
  - packages/keystore-web/src/web-keystore.ts
  - packages/keystore-web/test/vault-store.test.ts
  - packages/keystore-web/src/pickle-vault.ts
  - packages/keystore-web/src/index.ts
  - packages/keystore-web/test/pickle-vault.test.ts
  - packages/keystore-web/test/e2e/keys-at-rest.test.ts
  - packages/crypto/src/index.ts
  - packages/crypto/test/pickle-export.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/keystore-web --fail-if-no-match exec vitest run test/pickle-vault.test.ts test/e2e/keys-at-rest.test.ts --passWithNoTests=false
  - pnpm -F @moneta/crypto --fail-if-no-match exec vitest run test/pickle-export.test.ts --passWithNoTests=false
  - pnpm -F @moneta/crypto --fail-if-no-match test
  - pnpm -F @moneta/keystore-web --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 640
roadmap: []
claimed_by: codex
branch: task/P4-03-keystore-web-pickle-vault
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
   round-trip through it. P3-21 also adds an export line there, hence `depends_on`.
1. `PickleVault.create({ keyStore: DeviceKeyStore, store: KeyValueStore, randomKey })` where
   `randomKey(): Uint8Array` returns 32 random bytes and is injected (the app passes the one from
   `@moneta/crypto`; this package does not generate keys itself — see Decisions).
2. `save(keys, owner, expectedRevision)` returns the new revision. `expectedRevision` is the value
   `load` returned, or `null` when the caller saw no pickle. It checks the revision first, so a stale save creates
   nothing, then gets or creates `pickle_key` — a new
   key is wrapped and stored with `putIfAbsent`, then the stored wrap is read back and unwrapped —
   and writes `pickle(pickle_key, keys, owner)` with `store.replace` (P4-05) only if the stored
   revision still equals `expectedRevision`. Otherwise it throws `VaultStaleError` (a typed error,
   distinct from a corrupt vault) and writes nothing: a stale key set never overwrites a newer one.
   The revision is the pickle's random nonce (unique per save, so it cannot repeat after a wipe).
   The raw `pickle_key` is zeroised after use. The caller reloads, merges and saves again.
   Read-write transactions of `idb-store.ts` ask for `durability: 'strict'`: with relaxed durability a
   power loss can bring back an older pickle after a save was reported done. The compare-and-set covers
   the pickle alone, so after sealing, `save` re-reads the wrapped `pickle_key` and throws
   `VaultStaleError` if a wipe replaced it meanwhile.
   The vault is bound to the store's generation (P4-02: the `generation` record, `Guard`): its writes
   carry that guard, so a tab left open across a logout and a new login writes nothing into the new
   store. Test it with two connections.
3. `load(owner)`: unwraps `pickle_key`, calls `unpickle`, returns `{ keys, revision }`; a missing
   record returns `undefined`; a wrong owner, a tampered pickle or a wrap that does not unwrap
   throws a typed `VaultError` (caller treats it as "log in again"), never partial data.
4. `wipe()` deletes both records; logout uses `WebKeyStore.wipe()` (P4-02), which removes these and
   the device keys. Nothing else is persisted (INVARIANT #17).

## Acceptance criteria

- [x] Round trip with a `WebKeyStore` and the in-memory store: `load` returns what `save` stored and its revision
- [x] The raw `pickle_key` bytes never appear in any value written to the store (test scans all stored values, including serialised CryptoKey-free blobs)
- [x] Wrong owner (`userId`, `serverName` or `deviceId` changed) fails; flipped byte in the pickle fails; a wrap blob from another device's key store fails
- [x] `wipe()` then `load()` returns `undefined`; a second `save` creates a new `pickle_key`
- [x] Two vaults on one store with genuinely different keys: B saves a rotated UMK and UEK, then A
      saves its older set with its old revision: `VaultStaleError`, and `load` returns B's keys
- [x] A wipe and a new login between the steps of a save never leave a pickle sealed under the old
      `pickle_key`; every write transaction is opened with strict durability
- [x] Two parallel first saves (`expectedRevision: null`) with different keys: one succeeds, one is
      `VaultStaleError`, one `pickle_key` remains, `load` returns the winner's keys
- [x] A save with a revision from before a wipe is `VaultStaleError` and leaves no `pickle_key` behind
- [x] e2e (`test/e2e/keys-at-rest.test.ts`): identity keys made with `@moneta/crypto` are saved
      through `WebKeyStore` + `PickleVault` over IndexedDB, the store is reopened, the loaded keys
      sign and open what the originals verify and seal; a rotation saved from a second handle
      survives a stale save from the first; `WebKeyStore.wipe()` leaves nothing after reopen
- [x] `import { pickle, unpickle } from '@moneta/crypto'` works and `test/index.test.ts` still passes
- [x] Every function, class and schema this ticket exports has a unit test, failure paths included
- [x] `scripts/ai/gate.sh tasks/P4-03-keystore-web-pickle-vault.md` passes

## Out of scope

- Merging two key sets after `VaultStaleError` (the sync layer), telling other tabs about logout
- Desktop (OS keychain) vault, biometric unlock, OPFS, the local SQLite

## Open questions

Which storage contract should make save and wipe atomic? A read followed by a pickle-only
replacement can race with a wipe and persist a pickle under a replaced wrap.

- **(A)** Extend `KeyValueStore`. Rule: atomically check generation and revision before creating a
  wrap, check both plus exact wrap bytes before committing, and check generation before deleting both
  vault records.
- **(B)** Require a separate vault store adapter. Rule: expose dedicated create, commit and wipe
  operations that enforce the same checks in strict IndexedDB transactions.

## Decisions

- **Atomic vault writes → (A)** (orchestrator, 2026-12-22; small, changeable later, no stored format
  changes). Overrides Requirement 2 and 4 where they differ. Extend `KeyValueStore`, in both stores:
  creating the wrapped key checks the bound generation and the expected pickle revision; the final
  pickle write checks the generation, the expected revision and the exact wrapped-key bytes; a vault
  wipe deletes both vault records only in the bound generation. Each is one strict read-write
  transaction. Existing operations keep their behaviour and existing tests stay unchanged.
  `web-keystore.ts` may change only to share the generation record's name. A failed check in `save`
  is `VaultStaleError`.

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

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 5: saves are conditional on a revision; a stale save throws `VaultStaleError` and writes
nothing (EC-131 closed). Finding 8: `depends_on` P3-21 (shared `packages/crypto/src/index.ts`) and
P4-05 (conditional write). Finding 9: failure paths and the cross-package e2e test added.

### 2026-12-22 — Claude — Planner (review round 1)

P5-08 and this ticket both edit `packages/crypto/src/index.ts`; P5-08 goes first and P5-79 follows this one. Keep the P5-08 exports.

### 2026-12-22 — Claude Opus 5.6 — Planner

Two requirements added from the P4-05 review.

### 2026-12-22 — Executor

Blocked on the atomic write contract described under Open questions. The existing `replace`
predicate receives only the target value, and `clearIf` clears the entire store. The in-memory
implementation is outside this ticket's allowed paths. Implementation and the gate are pending
resolution of the storage contract.

Spec readings: AGENTS.md INVARIANTS #2, #3 and #17. Crypto spec § Keys at rest on the client
requires the wrapped 32-byte pickle key and owner-bound pickle. § Encodings places the
24-byte revision nonce immediately after the `0x02` marker, consistent with `pickle.ts`.
Sync protocol § Client storage permits pickled keys on disk and requires logout to wipe the web
store. P4-02's `WebKeyStore.wipe` uses the generation guard, and P4-05's conditional replacement
checks only one record.

### 2026-12-22 — Planner (autonomous decision)

Open question answered: (A), see Decisions. Checked in the code: `replace` sees one record only and
`clearIf` clears the whole store, so the race is real. A keeps one store contract; B would add a
second one for a single caller. Allowed paths gain `memory-store.ts`, `web-keystore.ts` and
`test/vault-store.test.ts`.

### 2026-12-22 — Executor

Read AGENTS.md #2/#3/#17, crypto spec § Keys at rest and § Encodings, and sync protocol § Client storage.
Used the specified nonce as a hex revision and made wipe of a superseded generation a no-op.
Vault and crypto suites pass. Gate attempt 1 found size, type and lint issues now fixed. Attempts 2 and 3 failed only on the existing web test binding to localhost (`EPERM`). Escalation was rejected.

### 2026-12-23 — Claude — Orchestrator

The three failed gate runs were the sandbox denying loopback sockets, not the code. The full gate passed
outside it on the unchanged tree. Status set to review.

### 2026-12-23 — Claude — Orchestrator

`max_diff_lines` raised to 640: the Log and review rounds count towards it. Review round 1 on
2c81e4b: CHANGES REQUESTED (raw-key scan, wipe over IndexedDB untested, two nits).

### 2026-12-23 — Executor

Captured values at all five store write methods and checked their raw bytes and serialized forms.
Added regressions for both vault records staying deleted after IndexedDB reopens and for a matching
revision with a missing wrap returning `VaultStaleError`. Restored the generation comment and import
spacing. The full gate passed with `GATE_BASE=develop` on the first attempt.

Spec readings: AGENTS.md INVARIANTS #2, #3 and #17, crypto spec § Keys at rest on the client and
§ Encodings, sync protocol § Client storage, and the ticket's atomic write decision. These establish
wrapped-only storage, the pickle nonce layout, logout wipe behavior, and stale-save handling.
