---
id: P3-44
title: Follow-ups to the API scaffold: failure-path tests, package-filtered verify, provisional routes note
phase: 3
status: todo
size: S
risk: low
tier: C
human_review: optional
depends_on: [P3-16]
allowed_paths:
  - apps/api/README.md
  - apps/api/test/app-factory.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/app-factory.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match test
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 120
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

P3-16 was implemented before the review asked for failure-path tests of every export and for verify
commands that cannot pass when the package is missing. This closes both without changing P3-16.

## Context

Read before starting:

- `apps/api/src/app.ts`, `app.module.ts`, `health/*`, `apps/api/test/*` (P3-16)
- `tasks/P2b-15b-spec-unversioned-routes.md`

## Requirements

1. New test file: `createApp` rejects when a provider factory in `modules` throws (and does not exit
   the process); `AppModule.register()` with and without imports; `HEALTH_PATH` value.
2. README: the health route is provisional until P2b-15b writes it into the spec at the end of
   Phase 2b.

## Acceptance criteria

- [ ] The three failure and export tests above pass
- [ ] `pnpm -F @moneta/api --fail-if-no-match test` passes
- [ ] `scripts/ai/gate.sh tasks/P3-44-api-scaffold-followups.md` passes

## Out of scope

- Changing source files or existing tests

## Open questions

_None._

## Log

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Created for review findings 7 and 9 (the P3-16 branch already exists, so its ticket is not edited).
