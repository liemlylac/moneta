---
id: P5-07
title: Render integer balances without precision loss
phase: 5
status: review
size: S
risk: low
tier: C
human_review: optional
depends_on: []
allowed_paths:
  - packages/sync-core/src/presentation/minor-units.ts
  - packages/sync-core/src/presentation/minor-units.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/src/presentation/minor-units.test.ts
  - pnpm -F @moneta/sync-core exec vitest run --root src presentation/minor-units.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 190
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-07-minor-units
attempts: 0
---

## Goal

Render integer balances without precision loss.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/spaces.md` § Wallet payloads and History visibility
- `packages/sync-core/tsconfig.json`, `packages/sync-core/vitest.config.ts` and `packages/crypto/src/index.ts`

## Requirements

1. Implement formatMinorUnits(amount, currency) for validated bigint or safe integer amounts.
2. Print exact signed base-10 minor units with the currency and an explicit minor-unit label.
3. No decimal conversion, currency exponent assumptions or aggregation.
4. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.

### npm dependencies

No additional runtime npm dependencies. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Check zero, negative, maximum safe integer, bigint beyond that bound and two currencies.
- [x] Reject fractional and unsafe number inputs.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] No cross-module flow changes. Verify the isolated contract in the focused suite.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-07-minor-units.md` passes.

## Out of scope

- Authentication, sync decisions, persistence and screen wiring.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

The focused command runs with src as Vitest root while the original package config collects only test/. P5-01 adds normal discovery. Work on typed internal inputs only. Leave the v1 stubs and package entry point untouched.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Added `formatMinorUnits` with its suite; mutations fail the tests. Readings: output is
`<amount> <CUR> (minor units)`; the currency must match the wallet payload form `^[A-Z]{3}$`, so
hostile text is refused rather than printed; no digit grouping.
