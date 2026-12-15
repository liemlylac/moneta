---
id: P1b-03
title: v2 primitives: lp(), HKDF labels, XChaCha20-Poly1305 AEAD
phase: 1b
status: done
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-01, P1b-02]
allowed_paths:
  - packages/crypto/src/v2/encoding.ts
  - packages/crypto/src/v2/aead.ts
  - packages/crypto/src/v2/kdf.ts
  - packages/crypto/test/v2/primitives.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/primitives.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/primitives.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 300
roadmap: []
claimed_by: claude
branch: task/P1b-03-v2-primitives
attempts: 3
---

## Goal

The small building blocks every other v2 module uses: length-prefixed encoding, labelled HKDF,
and AEAD with a fresh random 24-byte nonce.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `docs/crypto-spec.md` § Primitives and the encodings fixed by P1b-01

## Requirements

1. `lp(...fields: Uint8Array[]): Uint8Array` — 4-byte big-endian length + bytes per field.
2. `hkdf(ikm, label, length)` where `label` is a typed union of the `moneta:<purpose>:v2` strings.
3. `seal(key, plaintext, aad)` / `open(key, nonce, ciphertext, aad)` with XChaCha20-Poly1305;
   `open` throws a typed error on failure, never returns `null`.
4. Randomness only from the CSPRNG of `@noble/hashes` (no `Math.random`).

## Acceptance criteria

- [x] `lp()` of different tuples never collides (property test over random splits)
- [x] AEAD round-trips; a flipped bit in ciphertext, nonce or AAD throws
- [x] Two encryptions of the same plaintext use different nonces
- [x] `scripts/ai/gate.sh tasks/P1b-03-v2-primitives.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).

### 2026-12-15 — Claude — Executor

Done; gate PASS on the third attempt (the first two were over `max_diff_lines`).

- `encoding.ts`: `lp`, `u32be`, `uint` (8-byte BE, number or bigint), `text` (UTF-8, no
  normalisation), `optional`, `list`, `pad` / `unpad` (crypto-spec § Composition). `EncodingError`.
- `kdf.ts`: `LABELS` (every `moneta:*:v2` label in the spec), `Label`, `HkdfLabel` (the five used as
  HKDF info), `hkdf(ikm, label, { length = 32, salt?, context? })`. Differs from the ticket's
  `hkdf(ikm, label, length)`: `link_key` needs a salt and SAS needs `info = lp(label, …)`.
- `aead.ts`: `seal` → `{ nonce, ciphertext }`, `open` throws `AeadError`, size checks.
- Left out to stay under 300 lines: the stored-blob helpers (`0x02 ‖ nonce ‖ ct`), for P1b-14 /
  P1b-15. No known-answer AEAD vector yet; `vectors-v2.json` (P1b-20) covers it.
- 2026-12-15: Merged into `develop` with the human's OK.
