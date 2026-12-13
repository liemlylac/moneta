---
id: P3-03
title: Add server-side helpers to packages/crypto (authKey hashing, random tokens, HMAC)
phase: 3
status: done
size: S
risk: high
tier: A
human_review: required
depends_on: []
allowed_paths:
  - packages/crypto/src/server.ts
  - packages/crypto/src/index.ts
  - packages/crypto/test/server.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/crypto test
max_diff_lines: 250
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

INVARIANT #2 forbids crypto primitives outside `packages/crypto`, and ESLint blocks `node:crypto`
in `apps/*`. The API needs a few primitives, so they are added here — reviewed once, used
everywhere.

## Context

- `AGENTS.md` — INVARIANTS #2, #8
- `docs/crypto-spec.md` § Key derivation ("the server stores Argon2id(authKey, salt_server)")
- `packages/crypto/src/keys.ts` — existing Argon2id usage and `ARGON2ID_PARAMS`

## Requirements

New file `src/server.ts`, exported from `src/index.ts`:

1. `hashAuthKey(authKey: Bytes): { hash: Bytes; salt: Bytes }` — Argon2id with a fresh 16-byte
   server salt, using the **same** params constant as the client unless the spec says otherwise.
2. `verifyAuthKey(authKey, hash, salt): boolean` — constant-time comparison.
3. `randomToken(bytes = 32): string` — CSPRNG, base64url.
4. `hmacSha256(key: Bytes, data: Bytes): Bytes` — used for deterministic fake salts (no user
   enumeration on prelogin) and refresh-token hashing.
5. `sha256(data: Bytes): Bytes` if needed by the above.

Use `@noble/*` like the rest of the package. Do not touch any existing function.

## Acceptance criteria

- [ ] Tests: verify accepts the right key, rejects a 1-bit-flipped key; two hashes of the same key
      differ (fresh salt); `randomToken` length and alphabet; HMAC matches an RFC 4231 test vector
- [ ] `test/vectors.json` untouched and still green
- [ ] `scripts/ai/gate.sh tasks/P3-03-crypto-server-helpers.md` passes

## Out of scope

- Changing Argon2id parameters (that is a Phase 8 review item).

## Open questions

_None._

## Log

### 2026-12-09 — Claude — Planner

Created — found while planning P3-04: the spec requires server-side Argon2id but ESLint (correctly)
blocks crypto in `apps/*`.

### 2026-12-13 — Claude — Planner

Superseded by ROADMAP v2 (design adopted 2026-12-09). Not started; re-planned as new
Phase 3 tickets once Phase 1b and 2b are done. Do not execute this ticket.
