# Moneta

A personal finance app with **full end-to-end encryption**, **wallet sharing** and **E2EE chat**
between users.

The server never sees your amounts, transaction dates, categories, notes or messages, and cannot
forge, reorder or roll back what it stores. It keeps signed ciphertext and helps sync it between
devices.

Moneta is a published protocol (`spec/`), a reference server (`apps/api`), official clients
(`apps/mobile`, `apps/web`, `apps/desktop`), a public instance and a push gateway on its own domain.
Use the public instance, or self-host and point any client at your server.

> **This is a vibe-coded project.** The code, tests and docs are written mainly by AI agents,
> [Claude](https://claude.com/claude-code) by Anthropic and [Codex](https://openai.com/codex) by
> OpenAI, under human direction. How that work is planned, checked and reviewed:
> [`docs/ai-workflow.md`](docs/ai-workflow.md).

## Contents

- [Progress](#progress)
- [Architecture](#architecture)
- [Encryption model](#encryption-model)
- [Repo layout](#repo-layout)
- [Getting started](#getting-started)

## Progress

Last updated 2026-12-15. Integration branch: `develop` (ticket branches merge here; `main` moves
from `develop` on review). Ticket details: [`tasks/`](tasks/); open questions:
[`tasks/QUESTIONS.md`](tasks/QUESTIONS.md).

| Phase                   | State                                                    |
| ----------------------- | -------------------------------------------------------- |
| 0′ Restart housekeeping | Done (v2 docs, Node 22, vitest 5, `moneta.example.yaml`) |
| 1a Hardware key spike   | Waiting for real devices (P1a-01)                        |
| 1b Crypto v2            | In progress: 19 of 26 tickets done                       |
| 2b Contracts            | Started: username rules, message / contact payloads      |
| 3 onward                | Not started (server work waits for 1b to be green)       |

Phase 1b tickets:

| Ticket | Scope                                                 | State |
| ------ | ----------------------------------------------------- | ----- |
| P1b-01 | Spec decisions and byte encodings                     | done  |
| P1b-02 | `@noble/*` v2 upgrade                                 | done  |
| P1b-03 | Primitives: `lp()`, labelled HKDF, XChaCha20-Poly1305 | done  |
| P1b-04 | `DeviceKeyStore` + test-only memory store             | done  |
| P1b-05 | Identity keys: UMK, UEK, device certificates          | done  |
| P1b-06 | HPKE (RFC 9180 vectors pass)                          | done  |
| P1b-07 | Signed records                                        | done  |
| P1b-08 | Keyring and epochs                                    | todo  |
| P1b-09 | History visibility (`from-join`)                      | todo  |
| P1b-10 | Device revocation                                     | todo  |
| P1b-11 | Withholding detection                                 | done  |
| P1b-12 | Recovery key and device link                          | done  |
| P1b-13 | OPAQUE wrappers                                       | done  |
| P1b-14 | Escrow                                                | done  |
| P1b-15 | Pickle                                                | done  |
| P1b-16 | DPoP and SSO nonce                                    | done  |
| P1b-17 | SAS                                                   | done  |
| P1b-18 | File keys                                             | todo  |
| P1b-19 | Scenario tests                                        | todo  |
| P1b-20 | `vectors-v2.json`                                     | todo  |
| P1b-21 | Retire v1 crypto                                      | todo  |
| P1b-22 | Client verification model (docs)                      | done  |
| P1b-23 | Test policy + first v2 e2e flow test                  | done  |
| P1b-24 | Per-device hash chain `prev_hash` (spec)              | done  |
| P1b-25 | `prev_hash` in signed records (code)                  | done  |
| P1b-26 | Separate OPAQUE identifiers for login and escrow      | done  |

## Architecture

| Layer          | Technology                                                                       |
| -------------- | -------------------------------------------------------------------------------- |
| Server         | NestJS (Fastify), PostgreSQL 16 (Citus when large), Redis, BullMQ; YAML config   |
| Object storage | S3-compatible or local disk (client-side encrypted files, presigned URLs)        |
| Mobile         | React Native + Expo, op-sqlite + SQLCipher, Secure Enclave / StrongBox key store |
| Web / desktop  | Static SPA with SQLite WASM; Electron wrapper for desktop with the OS keychain   |
| Crypto         | `@noble/*`, `@scure/bip39`, OPAQUE, RFC 9180 HPKE, Argon2id native/WASM          |
| Shared         | Turborepo + pnpm workspace                                                       |

- `packages/crypto`, `packages/schema`, `packages/protocol` and `packages/sync-core` are **shared
  verbatim** by every client; the most sensitive logic exists once and is tested once.
- The server is one image with **worker roles** (`generic`, `sync`, `messages`, `realtime`, `media`,
  `keys`, `background`, later `federation_*`). Run everything in one process, or each role as many
  instances; the YAML config declares which instance runs which background task.
- The database is sharded by `space_id` / `user_id` from the first migration and is reached only
  through storage ports, so it runs on one Postgres, on Citus, or later on a NoSQL store.
- One WebSocket per device carries new-data notifications, typing / "composing a transaction"
  indicators and presence.

Full design: [`docs/architecture.md`](docs/architecture.md).

## Encryption model

```
login        email + password via OPAQUE, or SSO (Google, Apple) — never used for keys
UMK          Ed25519 user master key   signs device certs, username claims, verified contacts
UEK          X25519 user encryption key receives space keys (HPKE, RFC 9180)
DSK          P-256 device key in Secure Enclave / StrongBox — signs records and DPoP proofs
EK_e / HK_e  per-space epoch keys       encrypt records (HK: hidden from from-join members)
record       XChaCha20-Poly1305(EK_e, pad(inner), AAD) + DSK signature, versioned
recovery     new device via QR device link, escrow (iCloud/Google E2EE store + escrow password + server pepper),
             or the 12-word recovery key
```

Consequences:

- **The password protects no key.** Forgetting it is a reset, not data loss; the server cannot crack
  it offline to read your data.
- **Revoking a member starts a new epoch**: O(members), not a re-encryption of the whole wallet. It
  does not claw back what the person already downloaded.
- **New wallet members see history from the join point by default**: an opening balance, then new
  transactions.
- **A stolen token is useless** without the device's hardware key (DPoP).
- **Lose every device, the escrow and the recovery key, lose the data.**

Full details: [`docs/crypto-spec.md`](docs/crypto-spec.md).

## Repo layout

```
moneta/
├── AGENTS.md                 ← invariants, read before writing code (any AI or human)
├── CLAUDE.md                 ← pointer to AGENTS.md
├── ROADMAP.md                ← implementation phases, work in order
├── tasks/                    ← one file per ticket: scope, status, hand-off log
├── scripts/ai/gate.sh        ← the quality gate every ticket must pass
├── docs/
│   ├── architecture.md       ← goals, threat model, components, decisions D1–D23
│   ├── crypto-spec.md        ← keys, record format, envelope, recovery, test vectors
│   ├── identity-and-auth.md  ← discovery, OPAQUE/SSO, DPoP, user ids, usernames, contacts
│   ├── spaces.md             ← wallets, history visibility, chat, presence/typing
│   ├── sync-protocol.md      ← pull/push, conflicts, realtime socket, client storage
│   ├── client-verification.md ← what clients verify, record states, warnings
│   ├── configuration.md      ← every moneta.yaml key with its default
│   ├── server.md             ← YAML config, worker roles, scaling, storage ports, push, federation
│   ├── ai-workflow.md        ← how AI agents plan, execute, review and hand off work
│   └── archive/              ← v1 documents
├── spec/                     ← published protocol (from Phase 2b)
├── packages/
│   ├── crypto/               ← every cryptographic operation
│   ├── schema/               ← Zod payload types + schema_version + migrate()
│   ├── protocol/             ← client↔server DTOs (from Phase 2b)
│   ├── sync-core/            ← cursor, queue, verification, conflict resolution
│   ├── keystore-*/           ← hardware / OS key stores (from Phase 4)
│   └── observability/        ← log + crash report scrubbing
└── apps/
    ├── api/                  ← reference server, worker roles
    ├── pusher/               ← push gateway, own service and domain (Phase 8)
    ├── web/                  ← SPA
    ├── desktop/              ← Electron wrapper (Phase 7)
    └── mobile/               ← Expo
```

`apps/api` never grows endpoints like `GET /transactions?category=food`: the server cannot read
records, so every query runs on the client.

## Getting started

Requirements: Node 22.12+, pnpm 9+, Docker.

```bash
pnpm install
cp moneta.example.yaml moneta.yaml   # server config (used from Phase 3)
docker compose up -d          # postgres + redis
pnpm -F @moneta/crypto test   # must be green before doing anything else
pnpm dev
```

The v1 crypto core (Phase 1) and data contract (Phase 2) are implemented and green; the v2 design
replaces them starting with Phase 1b.

The working order lives in [`ROADMAP.md`](ROADMAP.md). Do not skip phases — Phase 1b locks down the
crypto contract that everything else depends on.

## License

MIT.
