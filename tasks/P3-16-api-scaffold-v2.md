---
id: P3-16
title: Scaffold apps/api (NestJS + Fastify) with app factory and health endpoint
phase: 3
status: todo
size: M
risk: low
tier: B
human_review: optional
depends_on: []
allowed_paths:
  - apps/api/package.json
  - apps/api/tsconfig.json
  - apps/api/vitest.config.ts
  - apps/api/README.md
  - apps/api/src/main.ts
  - apps/api/src/app.ts
  - apps/api/src/app.module.ts
  - apps/api/src/health/*
  - apps/api/test/app.test.ts
  - apps/api/test/health.test.ts
  - pnpm-lock.yaml
allow_protected: []
verify:
  - pnpm install --frozen-lockfile=false
  - pnpm -F @moneta/api exec vitest run test/app.test.ts test/health.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
  - pnpm lint
max_diff_lines: 450
roadmap:
  - 3a Scaffold (NestJS/Fastify)
claimed_by:
branch:
attempts: 0
---

## Goal

A runnable `@moneta/api` workspace package every later 3a/3b ticket builds on: a Nest app on the
Fastify adapter built by a factory that tests can call without listening, and a health endpoint.
The v1 `apps/api` code is gone; only a README exists today.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #18, #22, #23, #25; Code conventions
- `docs/server.md` § Worker roles (the endpoint ↔ role rule), § Deployment
- `docs/configuration.md` § `server` (`disabled` exempts health), § Per-instance file (default port 8080)
- `docs/architecture.md` D20, D21
- `packages/sync-core/package.json` and `packages/observability/package.json` — the package shape
- `tasks/P3-01-api-scaffold.md` — the retired v1 scaffold, for the shape only (it reads env vars; this one must not)
- Research first: Nest + Vitest needs decorator metadata, which esbuild does not emit. Compare how
  existing NestJS/Fastify projects wire `unplugin-swc` (or an equivalent) into Vitest; record the
  choice in the Log.

## Requirements

1. `apps/api/package.json`: name `@moneta/api`, private, `type: module`; scripts `dev`, `test`
   (`vitest run`), `typecheck` (`tsc --noEmit`). Dependencies: `@nestjs/common`, `@nestjs/core`,
   `@nestjs/platform-fastify`, `fastify`, `reflect-metadata`, `rxjs`, `@moneta/observability`
   (`workspace:*`). No config or environment-variable reading anywhere (INVARIANT #25).
2. `tsconfig.json` extends `../../tsconfig.base.json` plus decorator options; `vitest.config.ts`
   with `include: ['test/**/*.test.ts']`.
3. `src/app.ts`: `createApp(options?: { logger?: LoggerService | false })` returns a `NestFastifyApplication` that is initialised but
   not listening (tests use `app.inject()`); `src/main.ts` calls it and listens on a port taken
   from a function argument (P3-17 later supplies it from config). `src/app.module.ts` is the root
   module; later tickets add module groups to it.
4. `src/health/`: `HEALTH_PATH` exported as a constant (provisional value `/_moneta/health`, see
   Open questions), `GET HEALTH_PATH` → `200 { "status": "ok" }`. It belongs to the `generic` role.
5. Fastify is created with `trustProxy` off for now (P3-25 owns client-IP rules) and no CORS.
6. Replace `apps/api/README.md`: how to run (`pnpm -F @moneta/api dev`), that configuration is YAML
   (docs/configuration.md), that the API never serves E2EE-touching code (INVARIANT #18).

## Acceptance criteria

- [ ] `createApp()` twice in one process yields two independent apps (test)
- [ ] `GET /_moneta/health` returns 200 with `{ "status": "ok" }` through `app.inject()` (test)
- [ ] An unknown path returns 404 JSON, not an HTML page (test)
- [ ] `pnpm typecheck`, `pnpm lint` green at the repo root; no `console.*`, no `process.env`
- [ ] `scripts/ai/gate.sh tasks/P3-16-api-scaffold-v2.md` passes

## Out of scope

- Config loading (P3-17..P3-20), logging/Sentry (P3-23), roles (P3-24), discovery (P3-29)
- Dockerfile and `build` script (Phase 3j)
- Any database or Redis connection

## Open questions

- Health path is not fixed by any spec. Default A: `/_moneta/health` (unversioned, so load
  balancers do not depend on the client API version). Option B: `/_moneta/client/v1/health`.
  Kept in one constant so the answer is a one-line change.

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a. Numbered P3-16 because P3-01..P3-15 are the retired v1 tickets.
