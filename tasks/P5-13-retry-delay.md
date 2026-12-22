---
id: P5-13
title: Compute offline backoff with an injected clock
phase: 5
status: review
size: S
risk: medium
tier: B
human_review: optional
depends_on: []
allowed_paths:
  - packages/sync-core/src/local/retry-delay.ts
  - packages/sync-core/src/local/retry-delay.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/src/local/retry-delay.test.ts
  - pnpm -F @moneta/sync-core exec vitest run --root src local/retry-delay.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 190
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-13-retry-delay
attempts: 0
---

## Goal

Compute offline backoff with an injected clock.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § The offline queue and Errors
- `packages/sync-core/tsconfig.json`, `packages/sync-core/vitest.config.ts` and `packages/crypto/src/index.ts`

## Requirements

1. Implement nextRetryAt(nowMs, failures, baseMs, capMs, retryAfterMs?) on internal integer durations.
2. Use capped doubling from the first failure, respect a longer server minimum and keep policy parameters supplied by callers.
3. No network, queue or retry classification.
4. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.

### npm dependencies

No additional runtime npm dependencies. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Test initial attempt, growth, cap, large counts, zero and invalid durations, overflow, and Retry-After beyond the cap.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] No cross-module flow changes. Verify the isolated contract in the focused suite.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-13-retry-delay.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

The focused command runs with src as Vitest root while the original package config collects only test/. P5-01 adds normal discovery. Work on typed internal inputs only. Leave the v1 stubs and package entry point untouched.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Added `nextRetryAt` in `src/local/retry-delay.ts` with its suite; mutations of the doubling, the
server minimum, the cap and each guard fail the tests. Readings: `failures = 0` is the initial
attempt (due now); a longer `retryAfterMs` wins over the cap; invalid input and a result past the
safe-integer range throw `RangeError` instead of being clamped.
