---
id: P5-10
title: Authenticate signed rows and stubs before replay
phase: 5
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: []
allowed_paths:
  - packages/sync-core/src/local/authorship.ts
  - packages/sync-core/src/local/authorship.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/src/local/authorship.test.ts
  - pnpm -F @moneta/sync-core exec vitest run --root src local/authorship.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-10-authorship
attempts: 0
---

## Goal

Authenticate signed rows and stubs before replay.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/client-verification.md` § Record pipeline
- `docs/crypto-spec.md` § Device certificate and Device revocation
- `docs/crypto-spec.md` § Records and Record kinds
- `packages/sync-core/tsconfig.json`, `packages/sync-core/vitest.config.ts` and `packages/crypto/src/index.ts`

## Requirements

1. Implement authenticateEntry over typed RecordEnvelope or StubEnvelope and an AuthorContext lookup port.
2. Fetch a missing certificate once per lookup attempt, then classify absence.
3. Use verifyStub on the original stub or stubOf(row), keeping the row for full verifyRecord later.
4. Distinguish signature, certificate, trust and cutoff failures.
5. Return authenticated evidence only, with no implied membership privilege.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Use real signed byte fixtures from `@moneta/crypto` with MemoryKeyStore. The unit under test receives typed evidence only. P5-24 covers integration into the pipeline.
8. The `AuthorContext` of this module requires `revocation: RevocationIndex` (crypto's optional field made required; "none held" is an explicit empty index built with `buildRevocationIndex`). Every later caller takes this type.

### npm dependencies

Use `@moneta/crypto`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Real signed tests cover unknown device after one fetch, cutoff and cutoff+1, foreign UMK, flipped nonce and ciphertext, and identical row/stub links.
- [x] A directory I/O error propagates separately.
- [x] Omitting `revocation` is a type error (`// @ts-expect-error` case under typecheck), and a held revocation rejects cutoff+1 through this context.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] No cross-module flow changes. Verify the isolated contract in the focused suite.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-10-authorship.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

The focused command runs with src as Vitest root while the original package config collects only test/. P5-01 adds normal discovery. Work on typed internal inputs only. Leave the v1 stubs and package entry point untouched.

### 2026-12-22 — Claude — Planner (review round 1)

Finding 4: the revocation index is required in the sync-core context type. Owns EC-110.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Added `local/authorship.ts` (`authenticateEntry`, `AuthorContext`, `AuthorLookup`) and 14 tests.
Gate passes on the first run; each branch was broken once and a test (or, for the optional
`revocation` mutant, typecheck) failed. Owns EC-110 at the type level.

Spec readings for the reviewer:

- `AuthorLookup` is two calls, `held` (local) and `fetch` (directory), so "fetch once per attempt"
  is this module's rule. Errors from either propagate.
- The lookup is keyed by `deviceId` only; the port owns which user a device belongs to. A context
  for another device or user fails crypto's certificate match (`bad_device_cert`).
- `recordAad` runs before the lookup (pipeline step 1 before 2), so a malformed id never reaches
  the directory. Byte lengths and `format` range are left to `verifyStub`.
- Reasons are crypto's `RecordErrorCode` unchanged plus `unknown_device`. A `RevocationError`
  (index built for another user) is a caller bug and propagates.
- A row's ciphertext is only hashed here: `verifyRecord` must still run (length, write rights,
  AEAD). Membership and the stub-with-no-row exception are P5-24's.
