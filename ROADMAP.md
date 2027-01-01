# Roadmap (v2)

Principle: **build one vertical slice, not one horizontal layer at a time.** The real milestone is
Phase 6: register, restore, link a device, share a wallet with `from-join` history, revoke, replay a
stolen token — with real encrypted data, against both the public build and a self-hosted stack.

Work in order; never skip a phase. Tick a checkbox in the same commit that completes the work.
Design: [`docs/architecture.md`](docs/architecture.md) and the documents it links; `D1`–`D23` refer
to its decision index. The v1 roadmap
(Phases 0–2 done) is archived in [`docs/archive/ROADMAP-v1.md`](docs/archive/ROADMAP-v1.md).

## Done under v1

- Phase 0 — workspace, ESLint enforcement of INVARIANTS #2/#3/#6, Vitest, compose, CI.
  `packages/observability` scrubbing is done; `Sentry.init()` waits for the apps (Phase 3 / 5).
- Phase 1 — `packages/crypto` v1 (Argon2id/HKDF, X25519 seal, records with AAD and padding, rotation,
  recovery code, files), green with immutable `vectors.json`.
- Phase 2 — `packages/schema` (payloads, integer money, `SCHEMA_VERSION`, `migrate`, envelope,
  `uuidv7`).

## What exists today and what happens to it

| Today                                                                  | v2                                                                                               |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `packages/crypto` (Argon2/HKDF/GCM/seal/records/rotate/files/recovery) | Records, padding, file encryption, recovery code kept; key derivation, seal, rotation rewritten  |
| `packages/schema`                                                      | Kept; envelope and inner record extended (D4, D5)                                                |
| `packages/observability`                                               | Kept as is; allow-list gains `epoch`, `author_device_id`                                         |
| `packages/sync-core` (stubs)                                           | Interfaces revised for signatures/versions                                                       |
| `tasks/P3-*` (15 tickets, none started)                                | Superseded (marked `done` 2026-12-13); re-planned after 2b. P3-01 used env config: rewrite (#25) |
| `scripts/ai/gate.sh`, `docs/ai-workflow.md`                            | Kept                                                                                             |

## Phases

Work in order; the vertical slice (Phase 6) stays the real milestone.

```
0′ → 1a → 1b → 2b → { 3 ∥ 4 } → 5 → 5′ → 6 → 7 → 8 → 9 → 10 → 11
```

- 3a and 3b may start once 1b is done; 3c onward needs `packages/protocol` from 2b, because no
  endpoint may exist outside `spec/` (INVARIANT #24).
- Phase 3 holds only what the Phase 6 slice needs, in `all` mode on plain Postgres. Scale-out work
  (Citus, split roles, per-role grants, abuse controls) waits in Phase 10, behind a working product.
  The shard rules (D20) still apply from the first migration, because retrofitting them is expensive.

### Phase 0′ — Restart housekeeping (S)

- [x] Adopt the v2 design: `docs/architecture.md`, `crypto-spec.md` v2, `identity-and-auth.md`,
      `spaces.md`, `sync-protocol.md` v2, `server.md`; AGENTS.md invariants; v1 docs archived
- [x] Commit the pending AGENTS.md / ai-workflow / tasks / docs work
- [x] Upgrade `uuid`, vitest; CI Node 20 → 22 LTS (`@noble/*` 2 moves to 1b: upgrading it now would
      mean changing v1 code that is about to be deleted, under immutable `vectors.json`)
- [x] Replace `.env.example` with `moneta.example.yaml` (D19)
- [x] Mark `tasks/P3-*` superseded (status `done`, log "superseded by ROADMAP v2")

### Phase 1a — Hardware key spike (S, timeboxed 3 days)

Throwaway Expo app on a real iPhone + Android: generate a non-exportable P-256 key, sign, export
public key, wrap/unwrap 32 bytes; same in a browser with WebCrypto. Confirm SQLCipher with op-sqlite.

**Done when:** the algorithm choices in D3/D7/D13 are confirmed on real devices, or amended.

### Phase 1b — Crypto v2 `packages/crypto` (pure, no I/O)

Before code: settle every open point in `docs/crypto-spec.md` as a spec ticket (`risk: high`,
human review) — key class, byte encodings, the device-revocation and withholding proposals,
escrow password stretching. `vectors-v2.json` freezes all of them. Done in P1b-01 (decisions in
`tasks/QUESTIONS.md`).

- [x] Spec decisions above accepted or amended in `docs/crypto-spec.md`
- [x] Upgrade `@noble/*` 1 → 2 and `@scure/bip39`; retire the v1 code and `vectors.json` together
- [x] `DeviceKeyStore` interface + an in-memory software implementation for tests
- [x] UMK / UEK generation, device certificates, cross-signing of another user's UMK
- [x] HPKE (RFC 9180) seal/open for epoch keys
- [x] Signed, versioned records (D4) + verification chain record → device cert → UMK
- [x] Device revocation records; `compromised` path rotates UMK/UEK (if the proposal is accepted)
- [x] Withholding detection: `dev_seq` / `version` accounting, stubs, `seen`, checkpoints (if
      accepted)
- [x] Space keyring: epoch creation, member add/remove records (D5, D15), linked-space membership
- [x] History visibility (D18): `EK`/`HK` per epoch, versioned opening snapshots,
      upgrade from-join → all; test that a from-join member cannot decrypt any pre-join version
- [x] Backup blob under recovery key; device-link channel (ephemeral X25519 + QR secret)
- [x] Escrow: escrow password + server `pepper` wrapping of the recovery key, escrow-password OPAQUE check (D1)
- [x] Pickled key store format (web/desktop at rest, D13)
- [ ] SSO nonce binding `SHA-256(lp(server_name, jkt, random))` (done, P1b-16) + ID-token checks (D2,
      server side, Phase 3)
- [x] Handle claim signing/verification; contact pinning rules (D14)
- [x] OPAQUE client/server wrappers
- [x] DPoP proof creation/verification (ES256 via `DeviceKeyStore`)
- [x] Short authentication string (emoji/number) for user-to-user verification
- [x] File keys wrapped per epoch
- [x] `vectors-v2.json`
- [ ] E2E flow tests in `packages/crypto/test/v2/e2e/`, extended by every ticket that adds a step
      (started in P1b-23: identity, pinning, sealed space keys, pickle, DPoP, SSO nonce)
- [x] Scenario tests: register → link 2nd device → wallet → share with B → B verifies A →
      revoke B → B cannot read new epoch → recover on blank device; forged-author record rejected;
      rolled-back version rejected; server-added member ignored; hidden revocation detected;
      inflated `version` rejected; revoked device's later records rejected

**Done when:** tests green, and `docs/crypto-spec.md` v2 is sent for an external **design** review
(cheap now, expensive after launch).

### Phase 2b — Contracts `packages/schema` + new `packages/protocol`

- [x] Inner record, membership/keyring record kinds, device cert, backup blob schemas
- [x] `message`, `contact`, `opening_snapshot` payloads; username rules
- [x] Envelope v2 matching the server table 1-to-1
- [x] `packages/protocol`: Zod DTOs for every client↔server endpoint + discovery document +
      `capabilities`, shared by `apps/api` and clients, versioned `v1`
- [x] `spec/` v1 draft: client–server API (OpenAPI generated from `packages/protocol`), crypto,
      sync, push gateway API (D19)

### Phase 3 — Server `apps/api`, self-hostable (slice scope)

- [x] 3a Scaffold (NestJS/Fastify), `moneta.yaml` config + Zod validation of every key in
      `docs/configuration.md`, `_path` secrets, `server_name` lock, health, scrubbed telemetry,
      discovery endpoint, server key; stateless (D20); role-based bootstrap with one NestJS module
      group per role (D21), run and tested in `all` mode only; outbound HTTP client with per-purpose
      allow-lists (`outbound.*`), IP-range checks at connect time, no redirects
- [x] 3b Storage ports + `in-memory` adapter + conformance suite (D23); `postgres` adapter with
      schema + migrations (random `user_id`, `server_name`, `spaces`, `user_spaces`, `outbox`,
      envelope v2) following the D20 shard rules; CI runs the suite against plain Postgres
- [ ] 3c Email + OPAQUE register/login, devices, DPoP-bound access/refresh tokens, nonce + replay
      cache; email verification optional (off in the slice)
- [ ] 3c′ SSO Google + Apple: native ID-token login (nonce bound to server + DPoP key) and the
      browser OIDC path with PKCE one-time code
- [ ] 3c″ Escrow endpoints: escrow-password OPAQUE registration/check, `pepper` release, 10-attempt lockout
- [ ] 3d Key directory: UMK/UEK pub, device certs, cross-signatures, device revocations; query
      another user's keys
- [ ] 3d′ Usernames (claim, change, cooldown, exact lookup, discoverability), contact requests, block
- [ ] 3e Spaces (`personal` / `ledger` / `chat`), membership index, keyring records
- [ ] 3f Sync pull/push (idempotent by `(space_id, record_id)`, per-space `seq`, stubs for
      superseded versions if accepted; server checks device signature as defence in depth)
- [ ] 3f′ `background` tasks in-process: outbox, tombstone/stub purge, email
- [ ] 3g Attachments with storage drivers `s3` / `local`
- [ ] 3h `realtime` role: one WS per device with DPoP-issued tickets, new-`seq` fan-out across
      instances (ephemeral events and presence wait for Phase 7, where the UI uses them)
- [ ] 3i Rate limits (global + per action, Redis token buckets), request limits, registration
      on/off + tokens, RLS, metadata-only audit
- [ ] 3j Docker image + compose for self-hosters (`all` mode); integration test: 2 users, share,
      sync, revoke, stolen-token replay rejected, against real Postgres

### Phase 4 — Platform key stores (parallel with 3)

- [ ] `packages/keystore-expo` (Secure Enclave / StrongBox / TEE), `packages/keystore-web`
      (non-extractable wrap key + pickle key), `packages/keystore-desktop` (OS keychain)
- [ ] Recovery-key escrow on by default: CloudKit private DB `encryptedValues` (iOS), Block Store
      with E2EE check (Android); escrow password set at registration
- [ ] Device-run tests on at least one iPhone and one Android with StrongBox

### Phase 5 — Sync engine + local DB

- [ ] `records_enc` / `tx` as v1, plus the record pipeline of `docs/client-verification.md`:
      states, `records_rejected`, warnings W2–W6, W9, W12 as structured events
- [ ] Highest-version-per-record table (rollback guard); keyring state
- [ ] Encrypted local DB on mobile/desktop; web keeps `tx` in memory only and rebuilds it from
      `records_enc` at session start (D13); `rebuildDerived`; offline queue; tombstone purge
- [ ] First-sync progress screen

### Phase 5′ — Clients that can run the slice

Phase 6 needs screens and a scripted driver before the real UI of Phase 7 exists.

- [ ] `apps/cli` headless client: every slice step (register, link, wallet, invite `from-join`,
      SAS, revoke, replay, recover) through `packages/*` with the software `DeviceKeyStore`;
      runs as a CI integration test against the compose stack
- [ ] Hostile-server suite: a lying test double of the API, one CI test per attack in
      [`client-verification.md`](docs/client-verification.md#hostile-server-tests), each asserting
      the expected warning
- [ ] Skeleton mobile screens (unstyled, behind a dev flag): server entry, register/login, SSO,
      recovery key + escrow password, QR device link, SAS, wallet list, add transaction, invite, devices/revoke

### Phase 6 — The vertical slice (milestone)

Run first with `apps/cli` in CI, then by hand on real devices with the skeleton screens.

- [ ] Enter a server domain → discovery → register by email (recovery key shown, confirmed,
      escrowed with an escrow password); a second account registers with Sign in with Apple / Google
- [ ] New phone, same Apple/Google account: log in + escrow password → data restored without the paper key
- [ ] Link a second device by QR → all data shows up
- [ ] Set username; create wallet, add transaction; find B by `@b:server` and invite; B and A
      verify via SAS
- [ ] Invite C with the default (`from-join`) → C sees the opening balance and new transactions only; A edits a
      pre-join transaction → C's balance updates, C cannot read the transaction
- [ ] Revoke B → new epoch → B cannot read new records
- [ ] Replay a captured token from another machine → rejected
- [ ] Recover on a blank device with the recovery key
- [ ] Repeat the whole slice against a self-hosted compose stack on another domain

### Phase 7 — UI

- [ ] Ephemeral events and presence on the `realtime` role (D22), moved from Phase 3
- [ ] Design tokens shared between web, desktop and mobile
- [ ] Onboarding: choose server (public instance by default) → register by email or SSO → recovery
      key screen, confirmed by retyping 2 random words → escrow password
- [ ] Wallet list and balances (opening snapshot + transactions for from-join members)
- [ ] Fast transaction entry (the main path, fewest taps)
- [ ] List + filter + search on the local `tx` table; category management
- [ ] Wallet members: invite by username / contact / link with `from-join` or `all`, roles, revoke
- [ ] Contacts: username search, requests, invite link / QR, SAS / QR verification, key-change warning
- [ ] Trust UI: every warning of `docs/client-verification.md` (banners, badges, shields, details
      view), new-device banner (W8)
- [ ] Settings: devices with security level, revoke, escrow password change, username, presence visibility,
      biometric lock
- [ ] Presence on contacts and wallet members, with the visibility setting (D22)
- [ ] "A is adding / editing a transaction" indicator in the wallet (D22)
- [ ] `apps/desktop`: Electron wrapper of the web build with `keystore-desktop` and an encrypted
      local DB

### Phase 8 — Chat

- [ ] Push targets (moved from Phase 3): `pushers` register/delete per device; `push_delivery`
      calls the registered pusher URL through the outbound client (`outbound.pusher` allow-list at
      registration and at call time), rejected-token cleanup

The data model, keys and sync for chat exist since Phases 1b–5 (spaces); this phase is the product.

- [ ] DM from a contact; per-wallet chat created with the wallet, membership kept in step
- [ ] Messages, replies, edits, deletes, reactions, attachments, `txRef` to a transaction
- [ ] Newest-first sync with backward pagination; local FTS search; typing indicator (D22)
- [ ] Periodic epoch rotation for chat spaces
- [ ] `apps/pusher` as its own service on its own domain (one instance), spec'd notify API;
      `pusher_url` in the mobile config; Notification Service Extension / FCM handler; UnifiedPush
- [ ] E2EE profile (display name, avatar); block and report
- [ ] Slice: A and B chat in a DM and in their shared wallet; revoke B → B cannot read new messages

### Phase 9 — Features

- [ ] **CSV/JSON export** — high priority (see parallel tracks)
- [ ] Multi-currency + FX rate snapshots (online rates only after the demo; human, 2026-12-22)
- [ ] Budgets + a local notification when a limit is exceeded
- [ ] Reports and charts (SQL over `tx`)
- [ ] Recurring transactions
- [ ] Debt book: money lent and borrowed per person, with repayments (from the UI design;
      human, 2026-12-31). Data model not designed yet
- [ ] Receipt images, lazily loaded
- [ ] CSV / bank statement import, deduplicated on the client

### Phase 10 — Hardening & release

Moved from Phase 3 (scale-out and public-instance controls):

- [ ] Citus spike (timeboxed): schema distributed by `space_id` / `user_id`; co-location,
      uniqueness, FK and RLS behaviour; amend D20 if needed; CI runs the conformance suite on Citus
- [ ] Separate `background` role and `tasks` assignment (D21), instance registry, "task has no live
      instance" warning; Redis-locked periodic jobs
- [ ] Per-role Postgres roles and grants (D21 least privilege)
- [ ] Monthly active user cap, maintenance switch, CAPTCHA + terms at registration, admin CLI
- [ ] Split compose (one instance per role behind Caddy) + integration test in split mode

Release:

- [ ] Third-party crypto **code** audit
- [ ] Client-generated diagnostic bundle (anonymised, previewed by the user before sending)
- [ ] `spec/` v1 frozen; self-hosting guide, upgrade policy, client↔server compatibility table
- [ ] Log audit, privacy policy, account deletion, backup/DR
- [ ] Load test: linear scaling per role (`sync`, `messages`, `media`, `realtime` connections +
      presence fan-out) and with Citus workers (D20, D21, D22)
- [ ] Worker deployment guide (proxy routes, sizing per role)
- [ ] Fill in production YAML config (D19) (`server_name`, bundle/application IDs, SSO and
      push credentials)
- [ ] Public instance: Citus cluster, Redis Cluster, S3, pusher, quotas, anti-abuse, status page,
      Terms; clients default to it
- [ ] Store accounts (register now — see parallel tracks)

### Phase 11 — Federation

- [ ] `federation_reader` / `federation_sender` roles (D21); S2S API with HTTP Message Signatures
      (RFC 9421) using server keys; sender sharded by destination
- [ ] `outbound.federation` allow-list enforced in both directions (empty = off, `"*"` = open)
- [ ] Remote username lookup and key directory queries; cross-server contact requests
- [ ] Cross-server space membership (wallets and chats) via the home-server model
- [ ] Slice: A on server X shares a wallet and chats with B on server Y, revoke, recover

## Parallel tracks, starting now

**Recovery policy.** Written out before code: escrow on by default with an escrow password, mandatory recovery
key confirmation, prompt to link a second device ([`docs/crypto-spec.md`](docs/crypto-spec.md#recovery)).
Getting it wrong means permanent data loss.

**Data export.** With E2EE, if the app dies the user's data dies with it. CSV/JSON export ships in
v1 (Phase 9, high priority).

**Store accounts.** Register Apple Developer and Google Play accounts now — finance apps get extra
review questions.

## Risks

| Risk                                                      | Mitigation                                                                 |
| --------------------------------------------------------- | -------------------------------------------------------------------------- |
| Scope grows faster than a solo project can ship           | Phase 1a timebox; Phase 6 slice before any UI polish; federation last      |
| Native hardware-key modules are slow to get right in Expo | Spike first (1a); software `DeviceKeyStore` lets everything else proceed   |
| Users lose all devices and the recovery key               | Mandatory recovery key confirmation; prompt to link a 2nd device; export   |
| Version skew between app releases and self-hosted servers | Discovery version range; client supports current and previous API version  |
| A self-hoster's server is hostile to its own users        | That is exactly the threat model — nothing in v2 trusts the server         |
| Running a public instance is an ops + legal commitment    | Same build as self-host; launch only at Phase 10; quotas from day one      |
| Sharding retrofitted later is painful                     | Shard rules (D20) apply from the first migration; CI runs against Citus    |
| From-join balance drifts from full-history members' view  | Deterministic balance formula; scenario tests compare both views           |
| Chat widens the product before the ledger works           | Chat model ships with spaces in 1b–5, chat UI only after the Phase 6 slice |
| Push gateway is a central dependency for every server     | Content-free payloads; UnifiedPush and foreground WebSocket as fallbacks   |
| Escrow password brute-forced                              | Needs both the cloud blob and the server `pepper`; 10-attempt lockout      |
| SSO token replay between servers (shared client ID)       | Nonce bound to `server_name` + DPoP key, checked by every server           |
| `server_name` changed after users exist                   | Stored on first start; server refuses to boot on mismatch; delegation      |
| Server hides a revocation or a newer version              | Withholding detection in 1b (proposal); hidden-revocation scenario test    |
| Lost unlocked device keeps the shared UMK/UEK             | `compromised` revocation rotates UMK/UEK and starts new epochs (proposal)  |
