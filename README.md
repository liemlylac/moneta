# Moneta

A personal finance app with **full end-to-end encryption** and **wallet sharing** between users.

The server never sees your amounts, transaction dates, categories or notes. It only stores blocks
of ciphertext and helps sync them between your devices.

> Rename `moneta` to your own project name in each package's `package.json` and in the `@moneta/*`
> scope before you start.

## Contents

- [Architecture](#architecture)
- [Encryption model](#encryption-model)
- [Repo layout](#repo-layout)
- [Getting started](#getting-started)
- [What E2EE costs you](#what-e2ee-costs-you)

## Architecture

| Layer          | Technology                                                               |
| -------------- | ------------------------------------------------------------------------ |
| Backend        | NestJS (Fastify adapter), PostgreSQL 16, Redis, BullMQ                   |
| Object storage | S3 / Cloudflare R2 (client-side encrypted files, presigned URLs)         |
| Mobile         | React Native + Expo, op-sqlite + Drizzle                                 |
| Web            | Next.js App Router running as an SPA, SQLite WASM + OPFS                 |
| Crypto         | `@noble/ciphers`, `@noble/curves`, `@noble/hashes`, Argon2id native/WASM |
| Shared         | Turborepo + pnpm workspace                                               |

The key point: `packages/crypto`, `packages/schema` and `packages/sync-core` are **shared
verbatim** between web and mobile. The most sensitive logic exists in exactly one copy, and is
tested once.

## Encryption model

```
MK          = Argon2id(password, salt, m=64MB, t=3, p=1)
authKey     = HKDF(MK, "moneta:auth")   → sent to the server; server stores Argon2id(authKey)
KEK         = HKDF(MK, "moneta:enc")    → never leaves the device
(sk, pk)    = X25519 keypair
encPrivKey  = AES-256-GCM(KEK, sk)      → blob stored on the server, for multi-device sync
walletKey   = random 32 bytes           → one key per wallet
wrappedKey  = crypto_box_seal(walletKey, member_pk)   → HPKE, one row per member
ciphertext  = XChaCha20-Poly1305(walletKey, nonce, payload, AAD)
AAD         = wallet_id || record_id || key_version || schema_version
fileKey     = random 32 bytes           → a separate key for each attachment
```

Three important design consequences:

- **Changing the password is an O(1) operation** — only `encPrivKey` gets re-wrapped, transactions
  are not re-encrypted.
- **Revoking a share = rotating `walletKey`** to `key_version + 1`, re-encrypting every record in
  the wallet and re-wrapping for the remaining members. Note: this does not claw back data the
  other person already downloaded.
- **Lose the password, lose the data.** A recovery code (12 BIP39 words) wrapping `sk` a second
  time is mandatory, and shown at registration.

Full details: [`docs/crypto-spec.md`](docs/crypto-spec.md).

## Repo layout

```
moneta/
├── CLAUDE.md               ← architectural invariants, read before writing code
├── ROADMAP.md              ← implementation phases, work in order
├── docs/
│   ├── crypto-spec.md      ← crypto contract, envelope, test vectors
│   └── sync-protocol.md    ← pull/push, cursor, conflict, tombstone
├── packages/
│   ├── crypto/             ← keygen, wrap/unwrap, encrypt/decrypt, rotate
│   ├── schema/             ← Zod payload types + schema_version + migrate()
│   ├── sync-core/          ← cursor, queue, conflict resolution
│   └── observability/      ← log + crash report scrubbing, shared by all 3 apps
└── apps/
    ├── api/                ← NestJS: auth + sync, nothing else
    ├── web/                ← Next.js SPA
    └── mobile/             ← Expo
```

`apps/api` has a surprisingly small number of endpoints. If you find yourself writing
`GET /transactions?category=food`, you have drifted away from the architecture.

## Getting started

Requirements: Node 20+, pnpm 9+, Docker.

```bash
pnpm install
cp .env.example .env
docker compose up -d          # postgres + redis
pnpm -F @moneta/crypto test   # must be green before doing anything else
pnpm dev
```

The `@moneta/crypto` tests are currently `describe.skip` — they are the specification, written
ahead of Phase 1. Remove the `.skip` when you start implementing the crypto core.

The working order lives in [`ROADMAP.md`](ROADMAP.md). Do not skip phases — Phase 1 locks down the
crypto contract that everything else depends on.

## License

MIT.
