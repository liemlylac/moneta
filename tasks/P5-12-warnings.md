---
id: P5-12
title: Define structured client warning events
phase: 5
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P2b-05a]
allowed_paths:
  - packages/sync-core/src/local/warnings.ts
  - packages/sync-core/src/local/warnings.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/src/local/warnings.test.ts
  - pnpm -F @moneta/sync-core exec vitest run --root src local/warnings.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-12-warnings
attempts: 0
---

## Goal

Define structured client warning events.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/client-verification.md` § Warning catalogue
- `docs/client-verification.md` § Record pipeline
- `packages/sync-core/tsconfig.json`, `packages/sync-core/vitest.config.ts` and `packages/crypto/src/index.ts`

## Requirements

1. Define ClientWarning as a discriminated union for the complete catalogue including W1b and W5b.
2. Provide warningDetails and a per-space or contact reducer for emit, resolve and session dismiss.
3. Keep severity, action blocking, affected IDs, reasons, counts and times separate.
4. Project only explicit safe fields to UI or CLI, never log events or serialize untrusted objects.
5. Keep event projections distinct from the restricted safeLog field allow-list.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Include W13 for a verified chat message with an absolute time difference above ten minutes. Treat both times as display hints.
8. Include W24 (`client-verification.md`), with the affected user and chat, in its two forms: not added, and can still read.
9. Add a diagnostic event `space_kind_changed` (space id, pinned kind, served kind). It is not a catalogue code; see `tasks/QUESTIONS.md`.

### npm dependencies

No additional runtime npm dependencies. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Table-test severity variants, W3 counts, W6 badge plus banner, W9 attribution, W12 item, W23 stale and blocking, resolution and session dismissal.
- [ ] Extra secret-shaped properties never reach projections.
- [ ] Table-test both W24 forms and `space_kind_changed`; neither blocks writing.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] No cross-module flow changes. Verify the isolated contract in the focused suite.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-12-warnings.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

The focused command runs with src as Vitest root while the original package config collects only test/. P5-01 adds normal discovery. Work on typed internal inputs only. Leave the v1 stubs and package entry point untouched.

### 2026-12-22 — Claude — Planner (review round 1)

Finding 1: W24 comes from the P2b-05a text, so this ticket now waits for it. The kind event serves the space-kind pin.
