---
id: P5-12
title: Define structured client warning events
phase: 5
status: review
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
max_diff_lines: 580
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

- [x] Table-test severity variants, W3 counts, W6 badge plus banner, W9 attribution, W12 item, W23 stale and blocking, resolution and session dismissal.
- [x] Extra secret-shaped properties never reach projections.
- [x] Table-test both W24 forms and `space_kind_changed`; neither blocks writing.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] No cross-module flow changes. Verify the isolated contract in the focused suite.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-12-warnings.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

The gate fails only on diff size (432 > 400 before this note): 217 lines of code, 209 of tests.

- (A) Raise the limit. Rule text: `max_diff_lines: 500`. Nothing else changes. Recommended.
- (B) Split. Rule text: "P5-12 covers `ClientWarning` and `warningDetails`; a new ticket covers
  `warningKey`, `reduceWarnings` and `sentAtWarning` in `local/warning-state.ts`."

## Log

### 2026-12-22 — Moneta — Planner

The focused command runs with src as Vitest root while the original package config collects only test/. P5-01 adds normal discovery. Work on typed internal inputs only. Leave the v1 stubs and package entry point untouched.

### 2026-12-22 — Claude — Planner (review round 1)

Finding 1: W24 comes from the P2b-05a text, so this ticket now waits for it. The kind event serves the space-kind pin.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Code and tests are complete; 34 hand mutations all fail the suite. Readings, all changeable:

- W20 "badge or blocking banner" is severity `banner` with `blocks: write`; W5b stays `blocking`.
- W5b, W20, W23 and W5 take `badgeOnly` from the caller; it lifts the write block. W5 also takes
  `stubOnTop` for the "has not re-sent" wording.
- W24 has a third form `link_changed` for the catalogue's holder case, which names no removed user.
- Only `banner` severity can be dismissed; a change of severity or block shows it again. A
  dismissal never lifts `blocks`.
- `space_kind_changed` is `silent`. W13 times are milliseconds; exactly ten minutes is no warning.
- Projection keeps listed fields with id-like values only; `clearsWhen` is a hint, the caller
  emits `resolve`.

### 2026-12-22 — Claude Opus 5.6 — Planner (small decision)

Size question → A: `max_diff_lines: 500`. The reducer and its types are read together.

### 2026-12-22 — Claude Opus 5.6 — Planner (after review of 11245c4)

CHANGES REQUESTED: findings 1-3 accepted. A block is lifted only by its own cause: W5b and W20 carry the
record id of their cause, which is part of the key. `max_diff_lines: 580`.

### 2026-12-22 — Claude Sonnet 5.6 — Executor (review fixes)

Fixed findings 1-3: `badgeOnly` counts only as `true` on W5, W5b, W20, W23; W5b and W20 carry
`causeRecordId` (W5b: the held record or stub; W20: the skipped `epoch` record), part of the key;
each identity field has its own key assertion. 17 mutations of these fixes all fail the suite.
