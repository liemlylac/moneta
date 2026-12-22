---
id: P5-06
title: Explain the two wallet history choices
phase: 5
status: review
size: S
risk: low
tier: C
human_review: optional
depends_on: []
allowed_paths:
  - packages/sync-core/src/presentation/invite-text.ts
  - packages/sync-core/src/presentation/invite-text.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/src/presentation/invite-text.test.ts
  - pnpm -F @moneta/sync-core exec vitest run --root src presentation/invite-text.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 190
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-06-invite-text
attempts: 0
---

## Goal

Explain the two wallet history choices.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/spaces.md` § Wallet payloads and History visibility
- `docs/spaces.md` § Spaces and Chat
- `packages/sync-core/tsconfig.json`, `packages/sync-core/vitest.config.ts` and `packages/crypto/src/index.ts`

## Requirements

1. Implement historyText(choice) for typed all and from-join values, plus removalText().
2. Describe the opening balance, future transactions and hidden history, identify the default, and explain that removal cannot erase prior downloads.
3. Provide copy only.
4. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.

### npm dependencies

No additional runtime npm dependencies. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Both choices have distinct output.
- [x] Test that only from-join promises hidden history, and removal makes no retroactive promise.
- [x] Reject impossible choices at type level.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] No cross-module flow changes. Verify the isolated contract in the focused suite.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-06-invite-text.md` passes.

## Out of scope

- Authentication, sync decisions, persistence and screen wiring.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

The focused command runs with src as Vitest root while the original package config collects only test/. P5-01 adds normal discovery. Work on typed internal inputs only. Leave the v1 stubs and package entry point untouched.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Added `historyText` and `removalText` with their suite; mutations fail the tests. Copy follows
spaces § History visibility and § Wallets; wording is mine. The linked chat following the same
choice and pre-join edits are not mentioned, as the ticket does not ask for them.
