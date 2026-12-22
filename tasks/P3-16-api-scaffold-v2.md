---
id: P3-16
title: Scaffold apps/api (NestJS + Fastify) with app factory and health endpoint
phase: 3
status: done
size: M
risk: low
tier: B
human_review: required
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
  - eslint.config.js
  - pnpm-lock.yaml
allow_protected:
  - eslint.config.js
verify:
  - pnpm install --frozen-lockfile=false
  - pnpm -F @moneta/api exec vitest run test/app.test.ts test/health.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
  - pnpm lint
max_diff_lines: 500
roadmap: []
claimed_by: codex
branch: task/P3-16-api-scaffold-v2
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
   `@nestjs/platform-fastify`, `fastify`, `reflect-metadata`, `rxjs`, and the workspace packages every later 3a/3b ticket imports, declared here once so no
   other ticket edits this list for them: `@moneta/crypto`, `@moneta/schema`,
   `@moneta/observability` (`workspace:*`). (`@moneta/protocol` does not exist until Phase 2b;
   P3-39 declares it.) No config or environment-variable reading anywhere (INVARIANT #25).
2. `tsconfig.json` extends `../../tsconfig.base.json` plus decorator options and includes `src`
   and `test` (so type-aware lint sees both); `vitest.config.ts` with
   `include: ['test/**/*.test.ts']` and `exclude: ['test/**/postgres/**']`: the Postgres suites
   run under their own `test:pg` script (P3-36), so the default `pnpm test` needs no database.
3. `eslint.config.js` (protected; this ticket is allowed to touch it): add an override for
   `apps/api/**/*.ts` setting `@typescript-eslint/no-extraneous-class` to
   `['error', { allowWithDecorator: true }]`. `strictTypeChecked` otherwise flags every Nest module
   and provider class, so `pnpm lint` would fail on the first decorated class. Change nothing
   else in the file (P3-28 adds the HTTP restrictions later).
4. `src/app.ts`: `createApp(options?: { logger?: LoggerService | false; modules?: ModuleMetadata['imports'] })` returns a `NestFastifyApplication` that is initialised but
   not listening (tests use `app.inject()`); `src/main.ts` calls it and listens on a port taken
   from a function argument (P3-30 later supplies it from config). `src/app.module.ts` is the root
   module, built as `AppModule.register(imports)` so later tickets and the boot sequence hand it
   module groups through `modules` instead of editing it.
5. `src/health/`: `HEALTH_PATH` exported as a constant (provisional value `/_moneta/health`, see
   Decisions), `GET HEALTH_PATH` → `200 { "status": "ok" }`. It belongs to the `generic` role.
6. Fastify is created with `trustProxy` off for now (P3-25 owns client-IP rules) and no CORS.
7. Replace `apps/api/README.md`: how to run (`pnpm -F @moneta/api dev`), that configuration is YAML
   (docs/configuration.md), that the API never serves E2EE-touching code (INVARIANT #18).

## Acceptance criteria

- [x] `createApp()` twice in one process yields two independent apps (test)
- [x] `GET /_moneta/health` returns 200 with `{ "status": "ok" }` through `app.inject()` (test)
- [x] An unknown path returns 404 with the documented error body
      `{ "error": { "code": "not_found", "message": …, "retryable": false } }`
      (`docs/sync-protocol.md` § Errors), not an HTML page (test)
- [x] `pnpm typecheck`, `pnpm lint` green at the repo root with a decorated Nest module and
      controller in the tree; no `console.*`, no `process.env`
- [x] Only the `no-extraneous-class` override is added to `eslint.config.js` (diff review)
- [x] `scripts/ai/gate.sh tasks/P3-16-api-scaffold-v2.md` passes

## Out of scope

- Config loading (P3-17..P3-20), logging/Sentry (P3-23), roles (P3-24), discovery (P3-29)
- Dockerfile and `build` script (Phase 3j)
- Any database or Redis connection

## Open questions

_None._

## Decisions

- Health path is not fixed by any spec. Planner default (recorded in `tasks/QUESTIONS.md`, plan-3):
  `/_moneta/health` (unversioned, so load balancers do not depend on the client API version).
  Option B: `/_moneta/client/v1/health`. Kept in one constant so a change is one line.
- Revisit if: the human prefers the versioned path, or the Phase 2b catalogue names a health route.

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a. Numbered P3-16 because P3-01..P3-15 are the retired v1 tickets.

### 2026-12-22 — Claude — Planner (review round 1)

Added `eslint.config.js` (allow_protected, `human_review: required`) for the Nest `no-extraneous-class` override, the `modules` option of `createApp`, the shared workspace dependencies, the `test:pg` exclusion and the 404 body shape. The ROADMAP box 3a is ticked by P3-32, the last ticket of the group.

### 2026-12-22 — Executor — implementation

Built the Nest Fastify factory and dynamic root module using the prepared dependencies.
Health belongs to generic and stays on the root until P3-24 separates roles. The 404 filter
uses a fixed message to avoid echoing request data. Logging defaults to off. Provider errors
reject the factory promise so callers can handle startup failures.

Compared the [Nest recipe](https://docs.nestjs.com/recipes/swc) (Nest, MIT) with
[Supabase Server](https://github.com/supabase/server/blob/main/vitest.config.ts) (MIT).
Supabase isolates SWC in Vitest projects with explicit decorator settings, useful for mixed
suites. This package uses the simpler Nest ESM setup with MIT unplugin-swc reading decorator
settings from tsconfig. Development uses tsc for the same metadata. A constructor injection
test verifies the transform.

Gate passed on the first run against task/plan-3a-3b-keystore-web, including six API tests.
Compiled health passed via injection. Live startup reached listen but the sandbox denied
binding localhost port 8080 (EPERM) and the approval request failed. Review the API-only
ESLint override and verify live startup on a host that permits listening. No ROADMAP box
belongs to this ticket.

### 2026-12-22 — Orchestrator

Re-ran the gate (PASS). Live check outside the sandbox on 127.0.0.1:18080: health answers 200
`{"status":"ok"}` and an unknown path answers the JSON 404. Port 8080 itself was taken on this
machine by another container, so `pnpm -F @moneta/api dev` was not run as is.

### 2026-12-22 — Claude Sonnet 5.6 — Reviewer

APPROVE at `c2d0409`; orchestrator confirmed. 13/13 mutants killed. Follow-ups moved to P3-44: the dev
script fails once `src` imports a workspace package, router errors echo the URL to the sender, and
errors other than 404 lack the documented envelope.
