---
id: P1b-14
title: Recovery-key escrow: PIN + pepper wrapping
phase: 1b
status: done
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-03, P1b-13]
allowed_paths:
  - packages/crypto/src/v2/escrow.ts
  - packages/crypto/test/v2/escrow.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/escrow.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/escrow.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 350
roadmap:
  - Escrow: PIN/passphrase + server `pepper` wrapping of the recovery key, PIN OPAQUE check (D1)
claimed_by: claude-opus-5-5
branch: task/P1b-14-escrow
attempts: 1
---

## Goal

Wrap the recovery key for E2EE platform stores with PIN + server `pepper` (D1, INVARIANT #16).

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `docs/crypto-spec.md` § Recovery-key escrow

## Requirements

1. `escrow_key` and `escrow_blob` exactly as specified, Argon2id parameters per P1b-01.
2. PIN change rotates `pepper` and rewrites the blob.

## Acceptance criteria

- [x] Wrong PIN or wrong pepper fails
- [x] The blob alone, or the pepper alone, cannot be opened in a test harness
- [x] `scripts/ai/gate.sh tasks/P1b-14-escrow.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`

## Open questions

1. `stretched || pepper` is plain concatenation, not `lp`? Write it into § Encodings.
2. `salt_e` is exactly 16 bytes (RFC 9106)? Add to the spec.
3. Pure-JS Argon2id (`@noble/hashes`) as an interim vs the spec's "native or WASM".
4. "no digit-only PIN" read as: reject a password of only `\p{Nd}` after NFKC.
5. Password change: commit order/atomicity across server (`pepper` + escrow OPAQUE
   re-registration) and the cloud record; cloud record serialization (names, raw vs base64url).

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).

### 2026-12-15 — claude-opus-5-5 — Executor

`v2/escrow.ts`: stretch (Argon2id 19456/2/1, NFKC), `escrow_key`, `escrow_blob`, create/restore,
password change (fresh pepper + salt_e). The OPAQUE check is P1b-13/P1b-26 (`purpose: 'escrow'`).
Gate passed on attempt 1. Reviewer, please check these readings of the spec:

- `stretched || pepper` is plain concatenation (both fixed 32 bytes), not `lp`.
- `salt_e` length is unspecified; chose 16 bytes (RFC 9106) and require exactly 16.
- Argon2id is `@noble/hashes` (pure JS, ~100 ms in Node); output matches `node:crypto` argon2
  (test KAT). The spec says "native or WASM": a native binding may need to replace it on mobile.
- Policy: ≥ 8 code points after NFKC, ≠ login password; digit-only is not rejected.

### 2026-12-16 — claude-opus-5-5 — Executor (review round 1)

Reset to `in-progress`. Planner (orchestrator) raised `max_diff_lines` to 350. Gate 1: diff 383.
Open questions are for the human, not blocking; each needs a spec line before P1b-20 vectors.

1. Fixed, partly declined. A test builds the AAD by hand (u32be `lp`: label, `user_id`,
   `server_name`), derives `escrow_key` via `hkdfSync`, decrypts via `@noble/ciphers`; all four AAD
   mutations fail it. Declined `argon2Sync`: CI's Node 22 lacks it; the KAT already pins Argon2id.
2. Fixed (spec "no digit-only PIN", Q6a): reject only-`\p{Nd}` after NFKC; `1234567a` accepted.
3. Fixed: stretch/create/restore/change are async via `argon2idAsync`; KAT bytes unchanged.
4. Fixed: a 15-byte plaintext sealed under the real key and AAD is rejected by `openEscrow`.
5. Not done (orchestrator). Follow-up: optional `loginPassword` on `createEscrow` for the reuse check.

- 2026-12-16 — Review (claude-opus-5-5, same vendor; no different-vendor reviewer was available,
  the human accepted this): round 1 at fb9084e CHANGES REQUESTED (AAD layout unpinned, digit-only
  password accepted, Argon2id should be async). Round 2 at ee0ce6f APPROVE; bytes re-derived
  independently (hkdfSync + hand-built AAD; KAT re-checked with `argon2Sync` on Node 24.18); 17 of
  18 mutations caught. Follow-up nits: add `'①'.repeat(8)` so NFKC before the digit check is
  tested; `'1234 5678'` and whitespace-only passwords pass (open question 4). The five open
  questions stay with the human and must be settled before P1b-20 freezes vectors.
- 2026-12-16: Merged into `develop` with the human's approval.
