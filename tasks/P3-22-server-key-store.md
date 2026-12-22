---
id: P3-22
title: Server key store: load or generate the Ed25519 key, retired keys
phase: 3
status: todo
size: S
risk: medium
tier: B
human_review: optional
depends_on: [P3-20, P3-21]
allowed_paths:
  - apps/api/src/server-key/*
  - apps/api/test/server-key.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api exec vitest run test/server-key.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
  - pnpm lint
max_diff_lines: 350
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

At start the server has its Ed25519 signing key: read from `server.signing_key_path`, or created
there if the file does not exist. Retired keys from `server.old_signing_keys` are available so
their public halves can be published.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #2, #3, #25
- `docs/configuration.md` § `server` (`signing_key_path`, `old_signing_keys`)
- `docs/server.md` § Configuration (secrets as files), § Federation
- `docs/identity-and-auth.md` § Discovery and self-hosting
- `packages/crypto/src/server-key.ts` (P3-21)
- Research first: compare how Synapse, Conduit and Dendrite persist and rotate server signing
  keys (file format, permissions, behaviour when the file is missing or corrupt); record it in the Log.

## Requirements

1. `loadServerKey(config): Promise<ServerKeyStore>` with `current: { id, publicKey }`,
   `sign(message)`, `retired: { id, publicKey, expiredAt }[]`.
2. File content is the 32-byte seed, base64url text plus a trailing newline. Missing file → create
   it with mode `0600`, creating parent directories, never overwriting an existing file (create
   exclusively). A present file that does not decode → fail startup with the path, never
   regenerate silently (a regenerated key is a W7 warning on every client).
3. `old_signing_keys` entries are parsed with the P3-21 decoders; `expired_at` must be an ISO
   date; a retired id equal to the current id is an error.
4. The key store never logs or returns the seed; `toJSON`/`inspect` of the object show only ids.

## Acceptance criteria

- [ ] First start creates the file (mode 0600) and a second `loadServerKey` returns the same id
- [ ] A corrupt file fails startup and the file is unchanged
- [ ] Two concurrent first starts end with one key on disk and the same id for both (exclusive create)
- [ ] Retired key parsing: valid, bad prefix, duplicate of current
- [ ] The seed does not appear in `JSON.stringify`, `util.inspect` or any thrown error text
- [ ] `scripts/ai/gate.sh tasks/P3-22-server-key-store.md` passes

## Out of scope

- Publishing the key (P3-29), signing federation requests (Phase 11), rotating via CLI

## Open questions

- `old_signing_keys` is "still published so old signatures verify", but the discovery document
  (`identity-and-auth.md`) has only a single `serverKey`. This ticket only loads them. Where they
  are published is a spec decision for the Phase 11 federation design (A: a `retiredServerKeys`
  list in discovery, B: only in the federation key query).

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a.
