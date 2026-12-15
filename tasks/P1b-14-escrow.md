---
id: P1b-14
title: Recovery-key escrow: PIN + pepper wrapping
phase: 1b
status: review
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
max_diff_lines: 300
roadmap:
  - Escrow: PIN/passphrase + server `pepper` wrapping of the recovery key, PIN OPAQUE check (D1)
claimed_by: claude-opus-5-5
branch: task/P1b-14-escrow
attempts: 0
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

_None._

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
