---
id: P5-79
title: Provide PKCE and recovery confirmation helpers in the crypto package
phase: 5′
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-08, P4-03]
allowed_paths:
  - packages/crypto/src/index.ts
  - packages/crypto/test/auth-randomness.test.ts
  - packages/crypto/src/auth-randomness.ts
  - packages/crypto/test/e2e/auth-randomness.test.ts
allow_protected: []
verify:
  - test -s packages/crypto/test/auth-randomness.test.ts && test -s packages/crypto/test/e2e/auth-randomness.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/auth-randomness.test.ts test/e2e/auth-randomness.test.ts test/vectors-v2.test.ts --passWithNoTests=false
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 400
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-79-auth-randomness
attempts: 2
---

## Goal

Provide PKCE and recovery confirmation helpers in the crypto package.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/crypto-spec.md` § SSO nonce binding
- `docs/identity-and-auth.md` § Login and After login
- `docs/crypto-spec.md` § Recovery, Device link and Recovery-key escrow
- `packages/crypto/src/index.ts` and `packages/crypto/test/index.test.ts`
- Read the contracts and Logs of `P5-08` before starting.

## Requirements

1. Provide public helpers for fresh S256 PKCE verifier and challenge pairs, 32-byte native SSO randomness and two distinct unbiased recovery confirmation indexes from a validated word count.
2. Use the existing vetted dependencies and byte encoders within @moneta/crypto only.
3. Keep secret values out of errors and avoid any changes to frozen vectors.
4. Use the RFC example verifier dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk and challenge E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM.
5. Use the existing @noble/hashes SHA-256 and randomness helpers. Keep protocol decisions and OAuth redirects outside this module.

### npm dependencies

Use `@noble/hashes`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Test S256 against the published RFC 7636 Appendix B example, uniqueness and range, invalid counts, verifier syntax and length and fresh outputs.
- [x] Existing immutable suite stays green.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Extend the SSO and recovery flow in the new e2e file using software keys and genuine challenges.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-79-auth-randomness.md` passes.

## Out of scope

- Server wiring, other packages and existing test vectors.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Serialize the crypto root edit with P3-21 and P4-03. Preserve their exports whichever lands first.

### 2026-12-22 — Claude — Planner (review round 1)

Edge case: P4-03 also edits `packages/crypto/src/index.ts`, so this runs after it.

### 2026-12-24 — Claude Sonnet 5.6 — Executor

Added `auth-randomness.ts` with `createPkcePair`, `pkceChallenge`, `generateSsoRandom`,
`recoveryConfirmationIndexes` and `AuthRandomnessError`, exported flat at the root.
Own readings, for the reviewer:

- A valid word count is an integer 2..24 (24 = longest BIP39 mnemonic); recovery keys have 12.
- Indexes are zero-based and returned in ascending order; drawn by one-byte rejection sampling.
- The verifier is base64url of 32 random bytes; `pkceChallenge` enforces the RFC 7636 § 4.1 syntax.

Mutating each rule makes a test fail (`text(verifier.trim())` is equivalent, so it survives).
Gate run 1: three 5 s timeouts in `escrow` and `write-rules` tests at load ~200 (both files pass
alone). Run 2: lint, format and scope failed only on `apps/api/.boot-*` and `.dev-script-*` temp
directories left by the stopped run 1; removed. Run 3 passed.

### 2026-12-24 — Claude Opus 5.6 (orchestrator) — Reviewer: APPROVE (7b23779)

Stand-in for Codex, same vendor, allowed by the human for now. RFC 7636 appendix B vector, platform randomness only, rejection sampling without bias, no verifier in an error, vectors unchanged. All three readings are accepted; P5-52 passes the real word count.
