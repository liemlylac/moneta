---
id: P5-04
title: Describe record visibility in the skeleton views
phase: 5
status: review
size: S
risk: low
tier: C
human_review: optional
depends_on: []
allowed_paths:
  - packages/sync-core/src/presentation/item-label.ts
  - packages/sync-core/src/presentation/item-label.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/src/presentation/item-label.test.ts
  - pnpm -F @moneta/sync-core exec vitest run --root src presentation/item-label.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 190
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-04-item-label
attempts: 0
---

## Goal

Describe record visibility in the skeleton views.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/client-verification.md` § Record pipeline
- `docs/client-verification.md` § Warning catalogue
- `packages/sync-core/tsconfig.json`, `packages/sync-core/vitest.config.ts` and `packages/crypto/src/index.ts`

## Requirements

1. Implement itemLabel(state, showHidden, own) over the seven pipeline states as internal literals.
2. Return display text or no label using the state table, including optional hidden placeholders and the author-only skipped badge.
3. Never use this view helper to select data or permit writes.
4. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.

### npm dependencies

No additional runtime npm dependencies. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Table tests cover all states, hidden preference both ways, own versus other skipped records and the update prompt.
- [x] Exhaustiveness fails compilation on a missing case.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] No cross-module flow changes. Verify the isolated contract in the focused suite.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-04-item-label.md` passes.

## Out of scope

- Authentication, sync decisions, persistence and screen wiring.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

The focused command runs with src as Vitest root while the original package config collects only test/. P5-01 adds normal discovery. Work on typed internal inputs only. Leave the v1 stubs and package entry point untouched.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Added `itemLabel` with its table suite; mutations fail the tests, and removing a `case` fails
typecheck (`never` argument). Readings: labels quote the state table of client-verification
(`waiting for keys`, `hidden from me`, `update to read it`); the table gives no wording for the
skipped badge, so it is `not applied` (please confirm); `own` means written by this device;
`superseded`, `invalid` and `verified` have no item label (W18/W3 are separate warnings).
