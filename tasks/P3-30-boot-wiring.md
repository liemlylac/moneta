---
id: P3-30
title: Boot sequence: config, telemetry, server key, roles, listen
phase: 3
status: todo
size: S
risk: medium
tier: B
human_review: optional
depends_on: [P3-22, P3-23, P3-24, P3-25, P3-27]
allowed_paths:
  - apps/api/src/main.ts
  - apps/api/src/boot.ts
  - apps/api/src/app.ts
  - apps/api/test/boot.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api exec vitest run test/boot.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api test
  - pnpm -F @moneta/api typecheck
  - pnpm lint
max_diff_lines: 300
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

`moneta --config moneta.yaml [--config workers/x.yaml]` starts the server in `all` mode with
everything of 3a wired in the right order, and exits with a clear message on any config or key
error before it listens.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #3, #25
- `docs/server.md` § Configuration (several `--config` files merged in order), § Declaring which instance does what
- `docs/configuration.md` § Per-instance file (default port 8080, bind)
- `apps/api/src/config/index.ts` (P3-20), `telemetry/*` (P3-23), `server-key/*` (P3-22), `roles/*` (P3-24), `request-context/*` (P3-25), `outbound/*` (P3-27)

## Requirements

1. `boot.ts`: `boot(argv): Promise<RunningServer>` — parse `--config <path>` (repeatable, at least
   one required), `loadConfig`, install log sink, `loadServerKey`, then `createApp({ logger,
modules })` where `modules` is the one composition list of the slice: `ConfigModule.forRoot(config)`
   (P3-20), `ServerKeyModule.forRoot(store)` (P3-22), `RequestContextModule` (P3-25),
   `OutboundModule` (P3-27) and `buildRoleModules(config)` (P3-24); register the access log, and
   listen on `instance.listen`. Returns `{ app, port, close() }`. This is the only place that
   composes modules; later tickets (P3-32 for storage) add their entry here.
2. Boot order and failure behaviour: a `ConfigError` or key error prints one scrubbed message via
   `safeLog` and rejects before any socket is opened; `main.ts` turns that into exit code 1.
3. `close()` drains in-flight requests and releases the port (used by tests).
4. A hook list `startupChecks` (array of async functions `(ctx: BootContext) => Promise<void>`,
   where `BootContext = { config }` and later tickets extend it) run after config and before
   listen, so the `server_name` lock (P3-32) plugs in without restructuring `boot.ts`; registering
   a check is an edit to the list in `boot.ts` by the ticket that adds it.

## Acceptance criteria

- [ ] Boot with the fixture config from P3-20 on port 0 answers health, and `close()` frees the port
- [ ] Missing `--config` and a bad config file each reject before listening (port never bound — assert with a probe)
- [ ] A failing startup check prevents listening and its message is scrubbed
- [ ] No `process.env` read anywhere in `apps/api/src` (grep test)
- [ ] `scripts/ai/gate.sh tasks/P3-30-boot-wiring.md` passes

## Out of scope

- Docker image, auto-generated starter `moneta.yaml` (Phase 3j)
- Redis instance registry and heartbeat, SIGHUP reload

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a. Independent of P3-29 (discovery): that ticket adds its own module
to the role bootstrap and its own test.

### 2026-12-22 — Claude — Planner (review round 1)

Boot now owns the module composition list (config, server key, request context, outbound, roles); depends on P3-27 instead of "if merged". `startupChecks` and the storage wiring are owned by P3-32.
