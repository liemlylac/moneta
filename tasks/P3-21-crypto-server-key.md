---
id: P3-21
title: Server signing key primitives in packages/crypto (Ed25519 generate, encode, sign, verify)
phase: 3
status: done
size: S
risk: high
tier: A
human_review: required
depends_on: []
allowed_paths:
  - packages/crypto/src/server-key.ts
  - packages/crypto/src/index.ts
  - packages/crypto/test/server-key.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/crypto exec vitest run test/server-key.test.ts --passWithNoTests=false
  - pnpm -F @moneta/crypto test
  - pnpm -F @moneta/crypto typecheck
  - pnpm lint
max_diff_lines: 250
roadmap: []
claimed_by: codex
branch: task/P3-21-crypto-server-key
attempts: 0
---

## Goal

`apps/api` must create and publish an Ed25519 server key, but INVARIANT #2 forbids calling
`@noble/*` outside `packages/crypto`. This adds the few functions the server needs, nothing else.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #2, #8 (do not touch vectors)
- `docs/identity-and-auth.md` § Discovery and self-hosting (server key), § Discovery document (`serverKey` form: `ed25519:` + base64url of the 32-byte public key)
- `docs/crypto-spec.md` § Field types (`ed25519`: secret key = the 32-byte seed)
- `docs/server.md` § Federation (the key later signs RFC 9421 requests)
- `packages/crypto/src/identity.ts` — how Ed25519 keys are generated and signed today
- `packages/crypto/test/index.test.ts` — the export-surface test (do not edit; add exports that do not break it)

## Requirements

1. `generateServerKey(): { secretKey: Uint8Array; publicKey: Uint8Array }` — seed from the CSPRNG.
2. `serverKeyFromSeed(seed)` — derive the pair, reject a seed that is not 32 bytes.
3. `encodeServerKey(publicKey): string` → `ed25519:<43 base64url chars, no padding>`;
   `decodeServerKey(text)` rejects any other prefix, length, alphabet or padding.
4. `serverKeyId(publicKey): string` — first 8 bytes of SHA-256 of the public key, lowercase hex
   (stable id for the `old_signing_keys` map and for log lines).
5. `signWithServerKey(secretKey, message)` / `verifyServerSignature(publicKey, message, signature)`
   (verification returns a boolean, never throws on a bad signature).
6. Export from `packages/crypto/src/index.ts`; no change to any existing function or vector.

## Acceptance criteria

- [x] Round trip: encode → decode returns the same bytes; decode rejects wrong prefix, 42/44
      characters, padding, `+` / `/` alphabet, uppercase hex in the id
- [x] A fixed seed produces a fixed public key and id (frozen expectation inside the test, taken from RFC 8032 test vector 1)
- [x] Verify fails for a flipped message bit, a flipped signature bit and a wrong key
- [x] `vectors-v2.json` is untouched
- [x] `scripts/ai/gate.sh tasks/P3-21-crypto-server-key.md` passes

## Out of scope

- Key storage, file permissions, rotation (P3-22)
- RFC 9421 request signing (Phase 11)
- A new vector in `vectors-v2.json` (immutable after Phase 1b)

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a. Touches `packages/crypto`, hence risk high and a human review;
the diff is a new file plus one export line.

### 2026-12-22 — Claude — Planner (coordination note)

P3-21 and P4-03 each add export lines to `packages/crypto/src/index.ts`; merge them one after the other (a trivial rebase), do not run them as simultaneous branches off the same base.

### 2026-12-22 — P3-21 — Executor

Added seven server key functions through the crypto entry point. Seed import copies the input
so clearing the caller's buffer leaves the pair intact. Verification uses Noble's RFC 8032 mode
(`zip215: false`) and checks byte lengths before calling the verifier.

Discovery carries only the public key. The tests check lowercase ID output separately and
reject discovery text containing an uppercase ID. The decoder also rejects noncanonical
base64url by re-encoding the bytes. The fixed expectations use [RFC 8032 §7.1, test 1](https://www.rfc-editor.org/rfc/rfc8032.html#section-7.1)
and the first eight bytes of SHA-256 of that public key.

The gate passed on the first run against `task/plan-3a-3b-keystore-web`, including 21 focused
tests and all 504 crypto tests. Verified that `vectors-v2.json` is unchanged.

### 2026-12-22 — Claude Sonnet 5.6 — Reviewer

APPROVE at `3a97063`; orchestrator confirmed. RFC 8032 vector matches, strict verification rejects s+L,
small-order and non-canonical points. Follow-ups: EC-144, and `key_id` check in P3-22.
