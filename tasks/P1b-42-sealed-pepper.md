---
id: P1b-42
title: Seal the escrow pepper in the OPAQUE session and take it from the server
phase: 1b
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-41, P1b-14, P1b-20]
allowed_paths:
  - packages/crypto/src/escrow.ts
  - packages/crypto/src/kdf.ts
  - packages/crypto/src/index.ts
  - packages/crypto/scripts/vectors-v2.ts
  - packages/crypto/test/vectors-v2.json
  - packages/crypto/test/vectors-v2.test.ts
  - packages/crypto/test/sealed-pepper.test.ts
  - packages/crypto/test/escrow.test.ts
  - packages/crypto/test/crypto-surface.test.ts
  - packages/crypto/test/e2e/opaque-escrow.test.ts
  - packages/crypto/test/e2e/recovery-and-link.test.ts
allow_protected:
  - packages/crypto/test/vectors-v2.test.ts
  - packages/crypto/test/escrow.test.ts
  - packages/crypto/test/crypto-surface.test.ts
  - packages/crypto/test/e2e/opaque-escrow.test.ts
  - packages/crypto/test/e2e/recovery-and-link.test.ts
verify:
  - test -s packages/crypto/test/sealed-pepper.test.ts
  - pnpm -F @moneta/crypto exec vitest run --passWithNoTests=false
  - test "$(git diff develop -- packages/crypto/test/vectors-v2.json | grep -c '^-[^-]')" -le 1
max_diff_lines: 450
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P1b-42-sealed-pepper
attempts: 1
---

## Goal

`pepper` leaves the server only as `sealed_pepper`, and the client builds escrow with the pepper it opened.

## Context

- `AGENTS.md` — INVARIANTS #2, #3, #8, #11, #16
- `docs/crypto-spec.md` § Recovery-key escrow, § Setup, password change and restore, § Pepper transport
- `packages/crypto/src/escrow.ts`, `packages/crypto/scripts/vectors-v2.ts`
- `tasks/P2b-05a-spec-api-decisions.md` Q2 (decided: A, vector before the Phase 1b freeze)

## Requirements

1. `sealPepper` (server) and `openSealedPepper` (client) follow § Pepper transport byte for byte: 73 bytes,
   leading `0x02`, key and AAD as written there. The session key must have the length OPAQUE returns.
2. Opening fails with an `EscrowError` on another leading byte, another length, a wrong session key,
   `user_id` or `server_name`. There is no fallback construction.
3. The spec has the server draw `pepper`. `createEscrow` and `changeEscrowPassword` therefore take the new
   pepper as a parameter and never draw one; `generatePepper` is for the server.
4. The package root exports `openSealedPepper` and neither `sealPepper` nor `generatePepper`, as for the
   other server steps.
5. `vectors-v2.json` gains one entry for this construction, written by the generator from a fixed session key.
   Phase 1b is still open, so adding is allowed; every existing value stays byte-identical. Make the new
   draws last, so the earlier index-based draws do not move. If an existing value changes, stop and block.

## Acceptance criteria

- [x] E2E: setup check → open the pepper → build the escrow → restore on a fresh device → password change
- [x] Each failure of requirement 2 has a test, and so does a truncated and a bit-flipped blob
- [x] The vector test recomputes the new entry and checks its version byte
- [x] A test compares every earlier entry of the vector file with its value on `develop`; note the result in the Log
- [x] Existing tests change only for the new pepper parameter, the export list and the vector entry
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-42-sealed-pepper.md` passes

## Out of scope

- Server pairs, attempt counter and endpoints; the client escrow flow (P5-53).

## Open questions

_None._

## Log

### 2026-12-23 — Claude — Planner

The `packages/crypto` follow-up of P2b-05a Q2, which had no ticket. P5-53 waits for it.
Do not run beside P1b-38: both change `packages/crypto/src/index.ts`.

### 2026-12-23 — claude-sonnet-5-6 — Executor

`sealPepper` and `openSealedPepper` are in `escrow.ts`, the label is in `kdf.ts`, and the root exports
`openSealedPepper` only. `createEscrow` and `changeEscrowPassword` take the new pepper as their last
parameter. The e2e flow is in `test/e2e/opaque-escrow.test.ts`; `recovery-and-link.test.ts` needed no change.

- Vector: one new top-level entry `sealedPepper`, sealing the frozen escrow `pepper` for alice; its nonce is
  the last 24-byte draw. Compared with `develop`: every earlier entry is equal, 0 lines removed.
- The "compare with develop" test pins a SHA-256 of each earlier entry as it is on `develop`, because a test
  that runs `git show develop:` needs that ref in CI and compares nothing after the merge.
- Readings: the session key is 64 bytes (what `@serenity-kit/opaque` returns), checked on both sides; a
  wrong-length key or pepper is an `EscrowError` too. The client does not compare the new pepper with the
  old one (the spec leaves the draw to the server).
- No open-source comparison: the spec fixes the construction, and it reuses the package's AEAD, HKDF and `lp`.
- Gate: run 1 failed on one timeout in `apps/api/test/outbound/client.test.ts` (untouched here); run 2
  passed with no code change.

### 2026-12-23 — Codex gpt-6.3-astra — Reviewer: CHANGES REQUESTED (4177586)

Construction, version, owner binding, exports and all 26 earlier vectors verified; 565 tests pass. Two length
checks could be removed with every test green: `sealed_pepper` (1) and the session key on opening (2).

### 2026-12-23 — Claude Opus 5.6 — Executor (fix round 1)

Tests only. Both cases now use blobs that are authentic under the key given, so only the length check can refuse
them. Removing either check in `escrow.ts` fails `sealed-pepper.test.ts`.

### 2026-12-23 — Codex gpt-6.3-astra — Reviewer: APPROVE (9b2f73c)

The fix round closes the findings of the previous review; no new one. Orchestrator gate pass before the merge.
