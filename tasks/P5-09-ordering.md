---
id: P5-09
title: Select a signed winner and guard accepted versions
phase: 5
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: []
allowed_paths:
  - packages/sync-core/src/local/ordering.ts
  - packages/sync-core/src/local/ordering.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/src/local/ordering.test.ts
  - pnpm -F @moneta/sync-core exec vitest run --root src local/ordering.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-09-ordering
attempts: 0
---

## Goal

Select a signed winner and guard accepted versions.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § Conflicts and Deletion
- `docs/crypto-spec.md` § Integrity against a withholding server
- `docs/crypto-spec.md` § Record format
- `packages/sync-core/tsconfig.json`, `packages/sync-core/vitest.config.ts` and `packages/crypto/src/index.ts`

## Requirements

1. Implement compareCopies and chooseWinner over RecordHeader plus format from @moneta/crypto.
2. Require one space and record, checkRollback against the highest accepted version, then highest version and lower canonical authorDeviceId by byte order.
3. Report older, equal and losing separately so the caller can retain evidence.
4. No wall clock or seq tie-break.
5. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
6. Use real signed byte fixtures from `@moneta/crypto` with MemoryKeyStore. The unit under test receives typed evidence only. P5-24 covers integration into the pipeline.

### npm dependencies

Use `@moneta/crypto`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Permutation and cross-space tests cover ties, MAX_VERSION, replay below guard and higher format losing to lower author ID.
- [x] An invalid candidate cannot advance any guard.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] No cross-module flow changes. Verify the isolated contract in the focused suite.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-09-ordering.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

The focused command runs with src as Vitest root while the original package config collects only test/. P5-01 adds normal discovery. Work on typed internal inputs only. Leave the v1 stubs and package entry point untouched.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Added `local/ordering.ts` (`compareCopies`, `chooseWinner`) and 13 tests. Gate passes on the first
run; every guard and branch was broken once and a test failed each time.

Spec readings for the reviewer:

- `chooseWinner(candidate, highest)` takes the `record_versions` row (`spaceId`, `recordId`,
  `version`, `authorDeviceId`), so the guard works after the accepted copy is purged. It returns
  `wins` / `equal` / `losing` / `older` and the caller advances the guard only on `wins`.
- `equal` means the same `(version, authorDeviceId)` only. The spec orders nothing below that, so two
  different copies under one such key (a misbehaving author, EDGE-CASES EC-48) get no tie-break here.
  P5-24 must compare `record_hash` and keep the held copy; readers that saw them in another order
  can keep different ones.
- A header or `format` outside crypto's ranges throws `RecordError('malformed')`, checked through
  `recordAad` / `recordSigningInput` rather than a second copy of the ranges.
- The version chain (crypto-spec § Integrity rule 3) is not checked here (P5-24 requirement 11).
