---
id: P3-39
title: Declare the @moneta/protocol workspace dependency in apps/api
phase: 3
status: review
size: S
risk: low
tier: C
human_review: optional
depends_on: [P3-16, P2b-10, P3-17]
allowed_paths:
  - apps/api/package.json
  - apps/api/test/protocol-dependency.test.ts
  - pnpm-lock.yaml
allow_protected: []
verify:
  - pnpm install --frozen-lockfile=false
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/protocol-dependency.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 60
roadmap: []
claimed_by: Claude Opus 5.6
branch: task/P3-39-api-protocol-dependency
attempts: 0
---

## Goal

`apps/api` can import `@moneta/protocol`. P3-16 declares the other workspace packages, but
`packages/protocol` does not exist until P2b-10, and a `workspace:*` entry for a missing package
breaks `pnpm install`. One ticket owns this line so P3-29, P3-42 and the later endpoint tickets do
not each edit `apps/api/package.json` for it.

## Context

Read before starting:

- `AGENTS.md` — Code conventions (each package exports through one `src/index.ts`)
- `apps/api/package.json` (P3-16), `packages/protocol/package.json` (P2b-10)

## Requirements

1. Add `@moneta/protocol` (`workspace:*`) to `dependencies` in `apps/api/package.json`; update the lockfile.
2. `test/protocol-dependency.test.ts`: imports `API_PREFIX` from `@moneta/protocol` and asserts it is
   `/_moneta/client/v1`.

## Acceptance criteria

- [x] `pnpm install --frozen-lockfile` succeeds on the result; the test passes
- [x] No other line of `apps/api/package.json` changes
- [x] `scripts/ai/gate.sh tasks/P3-39-api-protocol-dependency.md` passes

## Out of scope

- Using the protocol anywhere else (P3-29, P3-42, later tickets)

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner (review round 1)

Created: the review found no ticket declaring `@moneta/protocol` for `apps/api`.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 8: after P3-17, which also edits `apps/api/package.json` and the lockfile.

### 2026-12-22 — Claude Opus 5.6 — Executor

Added the workspace dependency and a test that imports the package root. The lockfile gains only that link.
