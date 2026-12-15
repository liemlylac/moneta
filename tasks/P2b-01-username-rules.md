---
id: P2b-01
title: Username normalisation and validation (Zod)
phase: 2b
status: done
size: S
risk: low
tier: C
human_review: optional
depends_on: []
allowed_paths:
  - packages/schema/src/username.ts
  - packages/schema/src/index.ts
  - packages/schema/test/username.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/schema exec vitest run test/username.test.ts
max_diff_lines: 250
roadmap: []
claimed_by: Claude Opus 5.5
branch: task/P2b-01-username-rules
attempts: 0
---

## Goal

One shared definition of valid usernames for server and clients.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/identity-and-auth.md` § Identity (username rules)
- `packages/schema/src/payload.ts`
  (pattern)

## Requirements

1. `normalizeUsername(raw)`: NFKC, lowercase.
2. `Username` Zod schema: `[a-z0-9._-]`, 3–32 characters after normalisation, reserved names
   rejected (list in the same file).
3. `formatHandle(username, serverName)` → `@username:server`.

## Acceptance criteria

- [x] Tests cover NFKC folding, case, length bounds, forbidden characters and reserved names
- [x] `scripts/ai/gate.sh tasks/P2b-01-username-rules.md` passes

## Out of scope

- Server endpoints, cooldown logic

## Open questions

May this schema-only ticket run before Phase 1b is done? It touches no crypto and no
server schema, but AGENTS.md says never skip a phase. Asked as `tasks/QUESTIONS.md` Q2.

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 2b).

### 2026-12-15 — Claude Opus 5.5 — Executor

Added `packages/schema/src/username.ts`: `normalizeUsername` (NFKC → lowercase → NFKC, so
characters such as U+212A fold fully), the `Username` schema (output is the normalised form,
length checked after folding) with `RESERVED_USERNAMES`, and `formatHandle`. 10 tests.

- Reviewer: the reserved list is a first cut (operator, role and system words); extend as needed.
- `formatHandle` does not validate `serverName`; that schema belongs with the discovery work.
- 2026-12-15: Merged into `main` with the human's OK.
