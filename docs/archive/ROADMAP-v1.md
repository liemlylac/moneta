> **Archived.** This is the v1 document, superseded by the v2 design on 2026-12-09. Kept because
> `packages/crypto` still implements v1 until ROADMAP Phase 1b. Current version: [`docs/`](../).

# Roadmap

Principle: **build one vertical slice, not one horizontal layer at a time.**

The goal of Phase 0–5 is not "the backend is done" but proving exactly one path works:
_create 1 transaction on device A → sync it to device B → share the wallet with user C → revoke C_,
with real encrypted data. Once that path runs, everything else is repetition.

Work in order. Tick the checkbox in the same commit that completes the work.

---

## Phase 0 — Foundation

- [x] pnpm workspace + Turborepo, `tsconfig.base.json` with `strict: true`
- [x] ESLint + Prettier + working `pnpm typecheck` and `pnpm lint`
- [x] Vitest configured across the whole workspace
- [x] `docker-compose.yml`: Postgres 16 + Redis 7
- [x] GitHub Actions: typecheck + lint + test on every PR
- [ ] Sentry (or equivalent) initialised in all 3 apps, with scrubbing so it never swallows a payload
      → the scrubbing layer is done and tested in `packages/observability` (28 tests).
      `Sentry.init()` cannot be wired yet because `apps/*` are not scaffolded — do it in
      Phase 3 (api) and Phase 5 (web, mobile).

**Done when:** `pnpm install && pnpm test` runs clean on a blank machine.

ESLint enforces the INVARIANTS of `AGENTS.md` mechanically, not just by review:
`@noble/*` and `node:crypto` are blocked outside `packages/crypto` (#2), `console.*` is blocked
so every log goes through `safeLog()` (#3), `Math.random` is blocked inside `packages/crypto`,
and `@ts-ignore`/`any` are blocked.

The Phase 1 specification tests (`packages/crypto/test/scenario.test.ts`) are currently
`describe.skip` — remove the `.skip` when you implement the crypto core, do not write new
tests to replace them.

---

## Phase 1 — Crypto core `packages/crypto`

This is the most important phase. Pure functions: **no UI, no server, no network, no I/O.**

- [x] `deriveKeys(password, salt)` → `{ authKey, kek }` via Argon2id + HKDF
- [x] `generateUserKeypair()` → X25519 `{ sk, pk }`
- [x] `wrapPrivateKey(sk, kek)` / `unwrapPrivateKey(blob, kek)` — AES-256-GCM
- [x] `generateWalletKey()` → 32 bytes
- [x] `sealWalletKey(walletKey, recipientPk)` / `openWalletKey(wrapped, sk, pk)` — HPKE
- [x] `encryptRecord({ walletKey, walletId, recordId, keyVersion, schemaVersion, payload })`
- [x] `decryptRecord(...)` — verify the AAD, throw a clear error when it does not match
- [x] Pad ciphertext to a multiple of 256 bytes
- [x] `rotateWalletKey(oldKey, records)` → `{ newKey, reencryptedRecords }`
- [x] `generateRecoveryCode()` (BIP39, 12 words) + `wrapPrivateKeyWithRecovery` / `unwrap...`
- [x] `deriveFileKey()` + `encryptFile` / `decryptFile` + wrap `fileKey` with `walletKey`

Required tests:

- [x] Full scenario: register → log in → create wallet → add transaction → share with B →
      B can decrypt → revoke B → B cannot decrypt new records
- [x] Password change: old data still decrypts, `encPrivKey` changes, record ciphertext does **not**
- [x] Recovery via recovery code after forgetting the password
- [x] AAD tampering: swap `record_id` between two ciphertexts → must throw
- [x] `test/vectors.json` — fixed input produces fixed ciphertext

**Done when:** `pnpm -F @moneta/crypto test` is green. Actual run: ~280ms of test time (~550ms
wall clock including Vitest startup) on this machine. The original "under 200ms" bound assumed no
real Argon2id in the loop; see `docs/crypto-spec.md` for why the spec's cost parameter was lowered
(m=2MB/t=2, not the RFC-typical 64MB) to keep this fast with the pure-JS backend currently in use.
**Do not touch `apps/api` before this phase is green.**

---

## Phase 2 — Data contract `packages/schema`

- [x] Zod schemas for transaction, wallet, category and budget payloads
- [x] Money as an integer in the smallest unit + `currency` + an `fxRate` snapshot
- [x] `SCHEMA_VERSION = 1` exported publicly
- [x] `migrate(payload, from, to)` — only a `case 1` branch for now, but it must exist from v1
- [x] Define the plaintext envelope, matching the Postgres schema 1-to-1
- [x] A `uuidv7()` helper

**Done when:** the envelope is frozen and written into `docs/crypto-spec.md`.

---

## Phase 3 — API `apps/api`

Broken into tickets `tasks/P3-*.md` — see `docs/ai-workflow.md`. Tick boxes here when a ticket
that lists the item under `roadmap:` is done.

Only two groups of endpoints. If a third group appears, stop and revisit the architecture.

**Auth**

- [ ] `POST /auth/register` — accepts `authKey`, `salt`, `pk`, `encPrivKey`, `encPrivKeyRecovery`
- [ ] `POST /auth/login` → access token (15 minutes) + refresh token (rotation)
- [ ] `POST /auth/refresh`, `POST /auth/logout`
- [ ] `GET /auth/devices`, `DELETE /auth/devices/:id`
- [ ] `POST /auth/password` — updates only `authKey` + `encPrivKey`
- [ ] Rate limiting via `@nestjs/throttler` + Redis

**Sync**

- [ ] `GET /sync/wallets` — wallet list + the current user's `wrappedKey`
- [ ] `POST /wallets` / `POST /wallets/:id/members` / `DELETE /wallets/:id/members/:userId`
- [ ] `POST /wallets/:id/rotate` — accepts the re-encrypted record batch + new wrappedKeys,
      runs in a single transaction
- [ ] `GET /sync?walletId=&since=&limit=` → records + `nextSeq`
- [ ] `POST /sync/batch` — idempotent by `record_id`
- [ ] `POST /attachments/presign` (upload) + `GET /attachments/:id/presign` (download)
- [ ] WebSocket gateway: pushes only `{ walletId, newSeq }`, Redis adapter for fan-out

**Infrastructure**

- [ ] Drizzle migrations, schema exactly as in `docs/crypto-spec.md`
- [ ] Per-wallet `seq` sequence, unique index on `(wallet_id, seq)`
- [ ] Row-Level Security as a second line of defence
- [ ] An audit table that records metadata only

**Done when:** an integration test spins up 2 users, shares a wallet, pulls/pushes and revokes —
against a real Postgres.

---

## Phase 4 — Sync engine `packages/sync-core` + local DB

- [ ] SQLite layer 1 schema: `records_enc(record_id, wallet_id, seq, key_version, schema_version, nonce, ciphertext, dirty)`
- [ ] SQLite layer 2 schema: derived `tx(...)` + index on `(wallet_id, occurred_at)` + `tx_fts` FTS5
- [ ] `rebuildDerived(walletId)` — drop `tx` and rebuild it from `records_enc`
- [ ] Pull loop on a `last_seq` cursor, writing into `records_enc` then decrypting into `tx`
- [ ] Push queue: offline operations queue up, retry with backoff, idempotent
- [ ] Record-level LWW conflict resolution, tie-broken by `device_id`
- [ ] Tombstones + purge after 90 days
- [ ] A progress screen for the first sync on a new device (50k records ≈ 15–20MB)

**Done when:** turn on airplane mode, enter 5 transactions, turn the network back on → all 5
reach the server exactly once.

---

## Phase 5 — The vertical slice

No polished UI, it just has to work.

- [ ] Register + log in on mobile
- [ ] Create a wallet, add a transaction
- [ ] Log in with the same account on a second device → all data shows up
- [ ] Invite user B to the wallet → B can decrypt
- [ ] Revoke B → rotate the key → B loses access
- [ ] Change the password → data survives
- [ ] Recover with the recovery code on a blank device

**This is the project's real milestone.** After this phase, the rest is ordinary work.

---

## Phase 6 — UI per the design

- [ ] Design tokens shared between web and mobile
- [ ] Onboarding: register → **mandatory recovery code screen**, forcing the user to retype
      2 random words to confirm
- [ ] Wallet list, balances
- [ ] Fast transaction entry (the main path, optimised for the fewest taps)
- [ ] List + filter + search (running on the local `tx` table)
- [ ] Category management
- [ ] Wallet member management: invite, assign roles, revoke
- [ ] Settings: devices, change password, biometric lock

---

## Phase 7 — Features

- [ ] Multi-currency + FX rate snapshots
- [ ] Budgets + a local notification when a limit is exceeded
- [ ] Reports and charts (SQL over `tx`)
- [ ] Recurring transactions
- [ ] Receipt images, lazily loaded
- [ ] CSV / bank statement import, deduplicated on the client
- [ ] **CSV/JSON export** — high priority, see the note below

---

## Phase 8 — Hardening & release

- [ ] Client-generated diagnostic bundle (anonymised, user previews it before sending)
- [ ] Audit: no log contains a key, ciphertext or plaintext
- [ ] Get the crypto reviewed by a third party
- [ ] Privacy policy + account deletion flow
- [ ] Apple Developer + Google Play accounts (**register from Phase 0** — review takes a long
      time and finance apps often get extra questions)
- [ ] Load testing on the sync endpoints
- [ ] A backup + disaster recovery plan for Postgres

---

## Three things that run in parallel, starting at Phase 0

**Recovery policy.** Write it out in words before writing code: what happens when a user forgets
their password, when the recovery code screen appears, how confirmation is enforced. This is more
of a product problem than a technical one, and getting it wrong means a high rate of permanent
data loss.

**Data export.** With E2EE, if the app dies the user's data dies with it. An export button from
v1 is what makes people willing to trust it. Do not push this to v2.

**Store accounts.** Register today, not when release is close.
