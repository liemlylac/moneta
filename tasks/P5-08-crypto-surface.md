---
id: P5-08
title: Expose existing v2 client operations at the crypto package root
phase: 5
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-21b]
allowed_paths:
  - packages/crypto/src/index.ts
  - packages/crypto/test/crypto-surface.test.ts
allow_protected: []
verify:
  - test -s packages/crypto/test/crypto-surface.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/crypto-surface.test.ts test/vectors-v2.test.ts --passWithNoTests=false
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json
  - pnpm -F @moneta/crypto typecheck
  - pnpm -F @moneta/demo build
max_diff_lines: 400
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-08-crypto-surface
attempts: 0
---

## Goal

Expose existing v2 client operations at the crypto package root.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/crypto-spec.md` § Integrity against a withholding server
- `docs/crypto-spec.md` § Keyring and epochs, Replay and Concurrent transitions
- `docs/crypto-spec.md` § Device certificate and Device revocation
- `docs/crypto-spec.md` § Recovery, Device link and Recovery-key escrow
- `docs/identity-and-auth.md` § DPoP and Devices
- `packages/crypto/src/index.ts` and `packages/crypto/test/index.test.ts`
- Read the contracts and Logs of `P1b-21b` before starting.

## Requirements

1. Add named exports and necessary types from integrity, keyring, keyring-writer, keyring-replay, keyring-joiner, write-rules, history, revocation, recovery, device-link, dpop, sso-nonce, escrow and opaque.
2. Export only the functions and associated types required by P5-19 through P5-35 and P5-46 through P5-60. Check them against the source modules and their existing unit suites. Keep OPAQUE initialization lazy for browsers and Expo. If static imports would break those runtimes, isolate that export for the P5-50 prerequisite and report it.
3. Preserve flat exports, avoid duplicate symbols and leave pickle to P4-03 and server keys to P3-21.
4. No implementations or vectors change.
5. Check that importing the root still works in apps/demo without Node-only client dependencies.

### npm dependencies

Existing runtime packages are `@noble/ciphers`, `@noble/curves`, `@noble/hashes`, `@scure/bip39`, `@serenity-kit/opaque` and `uuid`. The demo check uses `vite`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Assert the exported operations match their tested implementations, exercise successful and tampered input via root imports and run the immutable vector suite.
- [ ] Check no server setup or raw primitive is newly public.
- [ ] Run the demo build.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] No cross-module flow changes. Verify the isolated contract in the focused suite.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-08-crypto-surface.md` passes.

## Out of scope

- Server wiring, other packages and test vectors.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Serialize the crypto root edit with P3-21 and P4-03. Preserve their exports whichever lands first.
