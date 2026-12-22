---
id: P3-22
title: Server key store: load or generate the Ed25519 key, retired keys
phase: 3
status: in-progress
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
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/server-key.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 350
roadmap: []
claimed_by: codex
branch: task/P3-22-server-key-store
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
   it with mode `0600`, creating parent directories, never overwriting an existing file. The write
   is atomic: the seed goes into a temporary file in the same directory (mode `0600`, flushed),
   which is then `link()`ed to the final name (fails if it exists) and unlinked, so a concurrent
   starter never reads a half-written file and loses the race cleanly by re-reading. A present
   file that does not decode → fail startup with the path, never regenerate silently (a
   regenerated key is a W7 warning on every client).
3. `old_signing_keys` entries are parsed with the P3-21 decoders; `expired_at` must be an ISO
   date; each entry's `key_id` must equal `serverKeyId(key)` of the decoded key, else startup fails
   naming the id; a retired key whose public key equals the current public key is an error, and so are two retired
   entries with the same public key (compare the public keys, not the 8-byte ids).
4. The key store never logs or returns the seed; `toJSON`/`inspect` of the object show only ids.
5. `server-key.module.ts`: `SERVER_KEY` injection token and a global
   `ServerKeyModule.forRoot(store: ServerKeyStore)` providing it by value, the same pattern as
   `ConfigModule` (P3-20). P3-29 and later tickets inject the store; the boot (P3-30) creates it
   with `loadServerKey` and passes the module to `createApp({ modules })`.

## Acceptance criteria

- [ ] First start creates the file (mode 0600) and a second `loadServerKey` returns the same id
- [ ] A corrupt file fails startup and the file is unchanged
- [ ] Two concurrent first starts end with one key on disk and the same id for both (exclusive create)
- [ ] An `old_signing_keys` entry whose `key_id` is not `serverKeyId(key)` fails startup
- [ ] Retired key parsing: valid, bad prefix, same public key as the current key, two retired
      entries with one public key
- [ ] A reader that opens the file while another starter is mid-create never sees a partial seed
      (the file appears only complete: assert via the temp-file-then-link order with an injected
      pause between write and link)
- [ ] `ServerKeyModule.forRoot(store)` makes `@Inject(SERVER_KEY)` resolve to the store
- [ ] The seed does not appear in `JSON.stringify`, `util.inspect` or any thrown error text
- [ ] Every function, class and schema this ticket exports has a unit test, failure paths included
- [ ] `scripts/ai/gate.sh tasks/P3-22-server-key-store.md` passes

## Out of scope

- Publishing the key (P3-29), signing federation requests (Phase 11), rotating via CLI

## Open questions

_None._

## Decisions

- `old_signing_keys` is "still published so old signatures verify", but the discovery document
  (`identity-and-auth.md`) has only a single `serverKey`. Planner default (recorded in
  `tasks/QUESTIONS.md`, plan-3): this ticket only loads them; where they are published is a spec
  decision for the Phase 11 federation design (A: a `retiredServerKeys` list in discovery, B: only
  in the federation key query).
- Revisit if: the human wants retired keys in discovery before Phase 11.

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a.

### 2026-12-22 — Claude — Planner (review round 1)

Atomic first write (temp file + link), retired keys compared by public key, and the `ServerKeyModule` token so later tickets inject the store.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Added the `key_id == serverKeyId(key)` check for `old_signing_keys`.
