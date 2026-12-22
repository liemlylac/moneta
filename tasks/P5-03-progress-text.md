---
id: P5-03
title: Format first sync progress for both screens
phase: 5
status: review
size: S
risk: low
tier: C
human_review: optional
depends_on: []
allowed_paths:
  - packages/sync-core/src/presentation/progress-text.ts
  - packages/sync-core/src/presentation/progress-text.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/src/presentation/progress-text.test.ts
  - pnpm -F @moneta/sync-core exec vitest run --root src presentation/progress-text.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 190
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-03-progress-text
attempts: 0
---

## Goal

Format first sync progress for both screens.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § First sync on a new device
- `packages/sync-core/tsconfig.json`, `packages/sync-core/vitest.config.ts` and `packages/crypto/src/index.ts`

## Requirements

1. Implement progressText(downloaded, checked, total?) returning two accessible strings for downloading and verifying.
2. Show x/y when known and counts alone otherwise.
3. Accept typed internal counts only, never derive readiness or interpolate server text.
4. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.

### npm dependencies

No additional runtime npm dependencies. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Cover zero, partial, complete, unknown total and unsafe counts.
- [x] Distinguish 500 downloaded and 497 checked.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] No cross-module flow changes. Verify the isolated contract in the focused suite.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-03-progress-text.md` passes.

## Out of scope

- Authentication, sync decisions, persistence and screen wiring.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

The focused command runs with src as Vitest root while the original package config collects only test/. P5-01 adds normal discovery. Work on typed internal inputs only. Leave the v1 stubs and package entry point untouched.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Added `progressText` with its suite; mutations of the bounds and the formatting fail the tests.
Readings: wording is `Downloading x/y` and `Verifying x/y`, both against the same total; without a
total only the count is shown; impossible counts throw `RangeError`.
