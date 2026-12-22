---
id: P5-05
title: Label device security levels in the client views
phase: 5
status: review
size: S
risk: low
tier: C
human_review: optional
depends_on: []
allowed_paths:
  - packages/sync-core/src/presentation/device-label.ts
  - packages/sync-core/src/presentation/device-label.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/src/presentation/device-label.test.ts
  - pnpm -F @moneta/sync-core exec vitest run --root src presentation/device-label.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 190
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-05-device-label
attempts: 0
---

## Goal

Label device security levels in the client views.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/identity-and-auth.md` § DPoP and Devices
- `docs/crypto-spec.md` § Keys at rest on the client and Device key store
- `docs/sync-protocol.md` § Client storage
- `packages/sync-core/tsconfig.json`, `packages/sync-core/vitest.config.ts` and `packages/crypto/src/index.ts`

## Requirements

1. Implement deviceLabel(level, current) over the existing SecurityLevel type from @moneta/crypto.
2. Show current device separately.
3. For software include the web script limitation from Client storage when called with a web platform hint.
4. Do not infer verification or access from level.
5. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.

### npm dependencies

Use `@moneta/crypto`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Exercise every level, current and other, browser versus simulator, and compile-time rejection of an unknown level.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] No cross-module flow changes. Verify the isolated contract in the focused suite.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-05-device-label.md` passes.

## Out of scope

- Authentication, sync decisions, persistence and screen wiring.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

The focused command runs with src as Vitest root while the original package config collects only test/. P5-01 adds normal discovery. Work on typed internal inputs only. Leave the v1 stubs and package entry point untouched.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Added `deviceLabel` with its suite; mutations fail the tests. Readings: the result keeps `level`,
`current` (`This device`) and `limitation` as separate fields; the web hint is the third argument
`'web'`; the limitation quotes Client storage and appears only for `software` with that hint.
