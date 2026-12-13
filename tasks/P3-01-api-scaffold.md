---
id: P3-01
title: Scaffold apps/api (NestJS + Fastify) with health check, env config and scrubbed telemetry
phase: 3
status: done
size: M
risk: low
tier: B
human_review: optional
depends_on: []
allowed_paths:
  - apps/api/*
  - pnpm-lock.yaml
allow_protected: []
verify:
  - pnpm -F @moneta/api typecheck
  - pnpm -F @moneta/api test
max_diff_lines: 500
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

A runnable `@moneta/api` workspace package that every later Phase 3 ticket builds on: boots,
validates its environment, logs only through `safeLog()`, and answers `GET /health`.

## Context

- `AGENTS.md` — INVARIANTS #2, #3; code conventions; commands
- `README.md` § Architecture (NestJS + Fastify adapter)
- `.env.example` — the variables the API reads
- `packages/observability/src/` — `safeLog`, `scrubEvent`, `scrubBreadcrumb`, Sentry options helpers
- `turbo.json` — the task names every package must expose (`build`, `test`, `typecheck`, `dev`)

## Requirements

1. `apps/api/package.json`: name `@moneta/api`, private, `type: module`; scripts `dev`, `build`,
   `test` (vitest), `typecheck` (`tsc --noEmit`). Depends on `@moneta/observability`,
   `@moneta/schema` via `workspace:*`.
2. `tsconfig.json` extends `../../tsconfig.base.json` (strict). `vitest.config.ts` like the packages'.
3. NestJS app on `@nestjs/platform-fastify`. `src/main.ts` (bootstrap) is separate from
   `src/app.module.ts` so tests can build the app without listening.
4. `src/config.ts`: Zod schema for every variable in `.env.example`; boot fails fast with a message
   naming the bad variable (never printing its value).
5. `GET /health` → `200 { "status": "ok" }`.
6. Logging: a Nest `LoggerService` adapter that forwards to `safeLog()`. No `console.*`.
7. Sentry: initialise only when `SENTRY_DSN` is set, with `beforeSend`/`beforeBreadcrumb` wired to
   `scrubEvent`/`scrubBreadcrumb` from `@moneta/observability`.
8. Replace `apps/api/README.md` with: how to run, env vars, "only two endpoint groups: auth, sync".

## Acceptance criteria

- [ ] `pnpm -F @moneta/api test` — test hits `/health` via `app.inject()` and gets 200
- [ ] Test: missing/invalid `DATABASE_URL` makes config loading throw, error names the key only
- [ ] Test: the Sentry `beforeSend` used by the app strips a fake payload field (reuse a scrub case)
- [ ] `pnpm typecheck`, `pnpm lint`, `pnpm test` green at repo root
- [ ] `scripts/ai/gate.sh tasks/P3-01-api-scaffold.md` passes

## Out of scope

- Database, Redis, auth, any endpoint other than `/health` (later tickets).
- Ticking the Phase 0 Sentry checkbox — web and mobile still need it.

## Open questions

_None._

## Log

### 2026-12-09 — Claude — Planner

Created from ROADMAP Phase 3.

### 2026-12-13 — Claude — Planner

Superseded by ROADMAP v2 (design adopted 2026-12-09). Not started; re-planned as new
Phase 3 tickets once Phase 1b and 2b are done. Do not execute this ticket.
