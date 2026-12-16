# Architecture (v2)

Moneta is a personal-finance app with end-to-end encryption, wallet sharing and E2EE chat. It is
built as **a protocol, a reference server and clients**: a published spec, a reference server,
official clients, a public instance and a push gateway. Anyone can use the public instance or
self-host; one client build works against any compatible server.

The server is a store and a relay, never a source of truth: clients verify everything they receive
and warn when the server's data does not hold up
([`client-verification.md`](client-verification.md)).

Adopted 2026-12-09. It replaces the v1 design in [`archive/`](archive/). `packages/crypto` still
implements v1 until ROADMAP Phase 1b.

## Document map

| Document                                           | Covers                                                                         |
| -------------------------------------------------- | ------------------------------------------------------------------------------ |
| This file                                          | Goals, threat model, components, decision index (D1–D23), accepted metadata    |
| [`crypto-spec.md`](crypto-spec.md)                 | Every key, every encryption and signature format, envelope, test vectors       |
| [`identity-and-auth.md`](identity-and-auth.md)     | Login (OPAQUE, SSO), DPoP, discovery, `user_id` / usernames, contacts, devices |
| [`spaces.md`](spaces.md)                           | Spaces, wallets, history visibility, chat, presence / typing / composing       |
| [`sync-protocol.md`](sync-protocol.md)             | Pull / push, conflicts, deletion, realtime socket, client storage layers       |
| [`client-verification.md`](client-verification.md) | What clients take from the server, how each item is verified, warnings         |
| [`configuration.md`](configuration.md)             | Every `moneta.yaml` key with its default: registration, rate limits, limits, … |
| [`server.md`](server.md)                           | Config (YAML), worker roles, scaling, storage ports, push gateway, deployment  |
| [`ai-workflow.md`](ai-workflow.md)                 | How agents plan, execute and hand off tickets                                  |
| [`../ROADMAP.md`](../ROADMAP.md)                   | Phases, in order                                                               |

## What changed from v1

- The password no longer protects encryption keys (v1 let the server brute-force it offline).
- Device keys live in the secure chip and bind every token (DPoP).
- Identities, records and memberships are signed (cross-signing).
- Key rotation is epoch-based: O(members), not O(records).
- Any client can point at any compatible server; identifiers are shaped for federation.
- Login by email + password (OPAQUE) or SSO; the recovery key is separate and escrowed by default.
- Random immutable `user_id` with an optional `@username:server` alias.
- Wallets generalise into spaces; E2EE chat reuses the same machinery.
- New wallet members get all history or, by default, an opening balance from the join point.
- The server is one image with worker roles, scales horizontally, and reaches storage only through
  ports that keep a NoSQL backend possible.

## Goals

1. The server learns no financial data or message content, and cannot **read, forge, reorder or
   silently roll back** a record, nor silently add a member to a space.
2. Keys at rest on a device are protected by hardware where the device has it (Secure Enclave,
   StrongBox, TEE).
3. A stolen access or refresh token is useless without the device's hardware key (DPoP).
4. One client build works against any compatible server the user types in (self-hosting).
5. Everything federation needs to be **identified, signed or addressed** is decided now, so
   federation needs no data migration later.
6. Users can chat end-to-end encrypted, one-to-one or inside a shared wallet.
7. The server scales horizontally — every role and the database — and the storage layer can move to
   a NoSQL store without touching domain code.

## Non-goals (v1)

Each one is a deliberate deferral, not an oversight.

| Non-goal                                           | Why                                                                                                                    |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Federation runtime (server-to-server)              | Phase 11. v1 only makes it possible (D10).                                                                             |
| Per-message forward secrecy (double ratchet / MLS) | A ledger must stay readable forever by every member device; FS would be undone by key backup anyway. Chat: see D16.    |
| Key transparency for usernames                     | Verification + TOFU pinning cover v1; a transparency log can come later (D14).                                         |
| Attestation-gated access                           | Play Integrity can only be verified with the publisher's Google keys — self-hosters cannot (D11).                      |
| Passkeys in the native app                         | iOS needs every relying-party domain in the app's associated domains; arbitrary self-hosted domains cannot work (D12). |
| Hiding the sharing graph / usage timing            | Accepted metadata leakage (below).                                                                                     |
| A NoSQL adapter                                    | The storage layer is ready for one (D23), but none is built until there is a reason.                                   |

## Threat model

| Adversary                                              | Must not be able to                                                                       |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| Malicious or compromised server (incl. someone else's) | read data; forge/alter/replay records; add members; swap a user's public keys unnoticed   |
| Network attacker                                       | anything beyond what the server can do (TLS + E2EE)                                       |
| Thief of an access/refresh token                       | use it from another device (DPoP + hardware key)                                          |
| Thief of a locked device                               | extract keys (hardware-wrapped, optional biometric)                                       |
| Space member                                           | write records that appear to come from another member                                     |
| Server lying about a username                          | point `@bob:server` at another key without the contact seeing a warning (D14)             |
| Push gateway operator                                  | learn message content or which space a notification is about (D17)                        |
| Revoked member                                         | read anything written after revocation                                                    |
| From-join member                                       | read any transaction written before they joined (D18)                                     |
| Attacker holding the user's iCloud/Google account      | open the escrowed recovery key without the escrow password and the server's `pepper` (D1) |
| Malicious server replaying an SSO ID token             | log in as the user on another Moneta server (D2)                                          |
| Server withholding records                             | hide a revocation or a newer version without clients noticing (crypto-spec § Integrity)   |
| Thief of an unlocked device                            | read data written after the user revokes it as `compromised` (UMK/UEK rotation)           |

Out of scope: malware on an unlocked device; data a revoked member already downloaded; the server
withholding data (availability — detectable, not preventable) — but withholding that would make
clients write under a revoked epoch is a confidentiality issue and must be detected
([crypto-spec § Integrity](crypto-spec.md#integrity-against-a-withholding-server)). Accepted: the
server can learn a weak escrow password by testing it against its own OPAQUE record
([crypto-spec § Escrow](crypto-spec.md#recovery-key-escrow-on-by-default)).

## Accepted metadata leakage

The server (and, where noted, others) can see:

- the number of records per space, ciphertext sizes after padding, write timestamps;
- the sharing graph: who is a member of which space, and each space's `kind`
  (`personal` / `ledger` / `chat`);
- `device_id`s and their security level — how many devices each user has;
- contact requests (who asked whom) and block lists;
- connection times (presence) and the timing of ephemeral events per space (D22);
- usernames and the email address used to log in (never shown to other users);
- the push gateway sees push tokens, timing and which server sent each notification — no space, no
  content; the server sees which pusher each device registered (D17).

It never sees amounts, currencies, dates of transactions, categories, notes, merchants, balances,
message bodies, who is typing versus composing, or which record is being edited.

## Components

| Component          | Repo path                                 | Notes                                                                                                    |
| ------------------ | ----------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Spec               | `spec/`                                   | Client–server API (OpenAPI generated from `packages/protocol`), crypto, sync, push; later S2S; versioned |
| Reference server   | `apps/api`                                | One image, several worker roles ([`server.md`](server.md)); same build as the public instance            |
| Push gateway       | `apps/pusher`                             | Own service on its own domain; the client registers its URL with its server, which calls it to notify    |
| Clients            | `apps/mobile`, `apps/web`, `apps/desktop` | Point at any spec-compliant server; desktop = Electron wrapper of the web build                          |
| Headless client    | `apps/cli`                                | Node client with no UI; runs the vertical slice end to end in CI and serves as a scripting tool          |
| Shared client core | `packages/*`                              | `crypto`, `schema`, `protocol`, `sync-core`, `observability`, `keystore-*`                               |

- **Spec first**: an endpoint or record kind exists only when it is in `spec/`. Third-party servers
  and clients are possible from day one.
- **Licence**: MIT for everything.
- **Public instance** at `moneta.liemlylac.com` (provisional) runs exactly the self-hostable build.

| Layer          | Technology                                                                    |
| -------------- | ----------------------------------------------------------------------------- |
| Server         | NestJS (Fastify), PostgreSQL 16 (Citus on the public instance), Redis, BullMQ |
| Object storage | S3-compatible (S3 / R2 / MinIO) or local disk                                 |
| Mobile         | React Native + Expo, op-sqlite (SQLCipher), native key store module           |
| Web / desktop  | SPA (static build), SQLite WASM; Electron for desktop                         |
| Crypto         | `@noble/*`, `@scure/bip39`, `@serenity-kit/opaque`, RFC 9180 HPKE, Argon2id   |
| Repo           | pnpm workspace + Turborepo, TypeScript strict, Zod at every boundary, Vitest  |

## Decision index

All decided on 2026-12-09.

| #   | Decision                                                                                        | Detail                                                                           |
| --- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| D1  | The password never protects E2EE keys; device link or recovery key; escrow with password+pepper | [crypto-spec § Recovery](crypto-spec.md#recovery)                                |
| D2  | Login: email + password (OPAQUE) or SSO Google + Apple                                          | [identity-and-auth § Login](identity-and-auth.md#login)                          |
| D3  | Key hierarchy UMK / UEK / DSK / HWK / epoch keys, with cross-signing                            | [crypto-spec § Keys](crypto-spec.md#key-hierarchy)                               |
| D4  | Records are signed, versioned and epoch-keyed                                                   | [crypto-spec § Records](crypto-spec.md#records)                                  |
| D5  | Membership and keyring are signed records; revoke = new epoch                                   | [crypto-spec § Keyring](crypto-spec.md#keyring-and-epochs)                       |
| D6  | Standard HPKE (RFC 9180)                                                                        | [crypto-spec § Primitives](crypto-spec.md#primitives)                            |
| D7  | Hardware key store behind one `DeviceKeyStore` interface                                        | [crypto-spec § Device keys](crypto-spec.md#device-key-store)                     |
| D8  | DPoP (RFC 9449) on every authenticated call; WebSocket tickets                                  | [identity-and-auth § DPoP](identity-and-auth.md#dpop)                            |
| D9  | Self-hosting first-class: discovery, versioned API, server key, no key-touching code served     | [identity-and-auth § Discovery](identity-and-auth.md#discovery-and-self-hosting) |
| D10 | Federation-ready now, federation later (home-server model)                                      | [server § Federation](server.md#federation)                                      |
| D11 | Attestation is a display signal, never a gate (public-instance anti-spam excepted)              | [identity-and-auth § Attestation](identity-and-auth.md#attestation)              |
| D12 | No passkeys in the native app (v1)                                                              | [identity-and-auth § Login](identity-and-auth.md#login)                          |
| D13 | Local data at rest: encrypted DB on mobile/desktop; web never persists decrypted data           | [sync-protocol § Client storage](sync-protocol.md#client-storage)                |
| D14 | Random `user_id`, optional `@username:server` alias, contacts, pinning                          | [identity-and-auth § Identity](identity-and-auth.md#identity)                    |
| D15 | Spaces: one container for wallets, chats and personal data                                      | [spaces § Spaces](spaces.md#spaces)                                              |
| D16 | E2EE chat as records in `chat` spaces                                                           | [spaces § Chat](spaces.md#chat)                                                  |
| D17 | Pusher on its own domain; client registers its URL; server calls it, content-free               | [server § Push gateway](server.md#push-gateway)                                  |
| D18 | Wallet history visibility `all` / `from-join` (default `from-join`)                             | [spaces § History](spaces.md#history-visibility)                                 |
| D19 | Protocol + reference server + clients + public instance; MIT; YAML config                       | [server § Configuration](server.md#configuration)                                |
| D20 | Horizontal scaling; schema sharded by `space_id` / `user_id`; Citus                             | [server § Scaling](server.md#scaling)                                            |
| D21 | Worker roles, task assignment, N instances per role                                             | [server § Workers](server.md#worker-roles)                                       |
| D22 | Presence, typing and "composing a transaction" as ephemeral events                              | [spaces § Ephemeral](spaces.md#presence-typing-and-composing)                    |
| D23 | Storage behind ports, ready for NoSQL                                                           | [server § Storage](server.md#storage-ports)                                      |

## Glossary

| Term           | Meaning                                                                                                                                                                      |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server_name`  | The server's permanent name (`example.com`); part of every user ID. Immutable once used.                                                                                     |
| `user_id`      | Random, immutable `u_<base32>`; globally `(user_id, server_name)`                                                                                                            |
| Space          | Container with members, a keyring and records: `personal`, `ledger` (wallet) or `chat`                                                                                       |
| Epoch          | A generation of a space's keys; a new one starts on every member add or remove (leave included), device revocation, from-join invite, or rotation; a role change starts none |
| `seq`          | Per-space, server-assigned, monotonically increasing write counter; the sync cursor                                                                                          |
| Role           | A slice of the server's endpoints or background tasks (`sync`, `realtime`, `background`, …)                                                                                  |
| Instance       | One running server process, with a name and a set of roles                                                                                                                   |
| Port / adapter | Storage interface used by domain code / its implementation for one database                                                                                                  |
