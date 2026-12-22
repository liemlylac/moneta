---
id: P5-02
title: Count download and verification work separately
phase: 5
status: review
size: S
risk: low
tier: C
human_review: optional
depends_on: []
allowed_paths:
  - packages/sync-core/src/presentation/progress.ts
  - packages/sync-core/src/presentation/progress.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/src/presentation/progress.test.ts
  - pnpm -F @moneta/sync-core exec vitest run --root src presentation/progress.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 190
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-02-progress
attempts: 1
---

## Goal

Count download and verification work separately.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § First sync on a new device
- `docs/sync-protocol.md` § Cursor, Pull and Record entries
- `packages/sync-core/tsconfig.json`, `packages/sync-core/vitest.config.ts` and `packages/crypto/src/index.ts`

## Requirements

1. Implement advanceProgress(state, event) for start, received, checked, complete and reset per space.
2. Track downloaded, checked and optional known total as safe counts.
3. A checked rejection counts as work.
4. Never infer a total from seq or treat the counts as verification decisions.
5. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.

### npm dependencies

No additional runtime npm dependencies. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Replay 50,000 items in batches, including rejected items.
- [x] Exercise unknown totals, empty spaces, interleaving, reset and impossible negative or over-counted input.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] No cross-module flow changes. Verify the isolated contract in the focused suite.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-02-progress.md` passes.

## Out of scope

- Authentication, sync decisions, persistence and screen wiring.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

The focused command runs with src as Vitest root while the original package config collects only test/. P5-01 adds normal discovery. Work on typed internal inputs only. Leave the v1 stubs and package entry point untouched.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Added `advanceProgress` (immutable counts per space); mutations of each guard fail the tests.
Readings: `total` only at `start`; over-counts throw; `complete` needs checked = downloaded
(= total if known); a new `start` needs `reset`. First gate run: diff over the cap, tests trimmed.
