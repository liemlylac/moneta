---
id: P5-08
title: Expose existing v2 client operations at the crypto package root
phase: 5
status: review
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
max_diff_lines: 480
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-08-crypto-surface
attempts: 3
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

- [x] Assert the exported operations match their tested implementations, exercise successful and tampered input via root imports and run the immutable vector suite.
- [x] Check no server setup or raw primitive is newly public.
- [x] Run the demo build.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] No cross-module flow changes. Verify the isolated contract in the focused suite.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-08-crypto-surface.md` passes.

## Out of scope

- Server wiring, other packages and test vectors.
- No changes to existing tests, specs or frozen vectors.

## Open questions

The work is complete, but the diff is over `max_diff_lines` (400). Which way?

- (A) The Planner raises `max_diff_lines` to 450; rerun the gate and set `review`. No code change.
- (B) Keep 400 and grant one more attempt, shortening this Log or the test by the excess lines.

## Log

### 2026-12-22 — Moneta — Planner

Serialize the crypto root edit with P3-21 and P4-03. Preserve their exports whichever lands first.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Named exports added for the 14 modules; `crypto-surface.test.ts` pins each module's exact share.
`server-key.js` kept; no implementation or vector changed. OPAQUE: a static export breaks runtimes
(`@serenity-kit/opaque` compiles WASM on import; with no `WebAssembly` the import throws
`ReferenceError`, checked in Node), so the four `client*` steps are async wrappers in `index.ts` over
`import('./opaque.js')`. `OpaqueError` is not exported (a class value needs the static import; match
`error.name`). `keyring-writer` imports `generateSpaceKey` from the index: a call-time-only cycle.

Exports each later ticket needs (besides what the root already had):
19 `buildRevocationIndex`, `evaluateUmkRotations`, revocation codecs; 20, 25 `assessSpace`,
`purgeFloors`, `stubsOnTop`; 21 `replayKeyring`, `replayFrom`, `admitJoiner`, `checkMemberList`,
`openKeyShare`, `parseKeyringPayload`, `KEYRING_SCHEMA_VERSION`; 22 `parseKeyringPayload`, `kPub`;
23 `writeBlocks`, `writeBadges`; 24 `inflatedVersions`, `isRevoked`, `withinRevocationCutoff`;
29, 30 `seenFor`, `completeFloors`, `checkpointDue`, writer types; 33 `redoAllowed`,
`rewriteTarget`, `buildWithdrawal`; 35 `acceptOpeningSnapshot`, `balanceOf`, `buildEdit`,
`editKeyClass`; 46 `createDpopProof`; 50 the OPAQUE steps; 51 `ssoNonceString`, `jwkThumbprint`;
52 recovery-key and backup functions; 53 `checkEscrowPassword`, `createEscrow`, `restoreEscrow`,
`escrowRecordKey`; 54 link QR functions, `encodeUserSecrets`, `decodeUserSecrets` (the link sends
them); 56 `buildGenesis`, `buildTransition`, `buildLinkedTransitions`, `buildOpeningSnapshot`,
`buildUpgrade`, `MAX_MEMBERS`; 57 `rotateCompromised`, revocation codecs; 58 (with 82) `buildLeave`,
`buildRoleChange`. 26-28, 31, 32, 34, 47-49, 55, 59, 60: nothing more.

Left out: OPAQUE server steps and setup; server-side or internal `verifyDpopProof`, `checkSsoNonce`,
`ssoNonce`, `normaliseHtu`, `base64url`; secret helpers no ticket calls (escrow internals,
`sealBundle`, `openBundle`, bundle and share codecs, `decodeFields`); what other exports already
reach (`stateAtNext`, `validate*`, `adjustmentsFor`); `LinkChannel` as a value; `aead`, `kdf`,
`encoding`; `changeEscrowPassword`; pickle (P4-03).
Reviewer: check the OPAQUE wrappers. P5-50 still needs the P2b-05a Q1 follow-up and finds no
server-side OPAQUE at the root for its fixture; P5-53 needs Q2; P5-79 adds its own helpers.
Gate runs 1 (408 lines, one lint error) and 2 (404 lines) failed; this Log was then shortened.
Own readings: "isolate that export" read as load lazily, still a root export; P5-58's scope read to
include leave and role changes through P5-82.

### 2026-12-22 — Claude Sonnet 5.6 — Executor (blocked)

Gate run 3 failed on diff size only (401 > 400); every other check, verify command included, passed
in that run. Three runs used, so the ticket is `blocked`. This entry and Open questions add lines.

### 2026-12-22 — Claude Opus 5.6 — Planner

Open question → **(A)**, limit 400 → 480: one line over, 60 of them this Log. Lazy OPAQUE wrappers
accepted: they keep the root importable without `WebAssembly`. Next: review by Codex (risk high, written
by Claude). Reviewer: check the exported secret helpers and the index ↔ keyring-writer cycle.
