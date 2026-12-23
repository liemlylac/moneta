---
id: P3-30
title: Boot sequence: config, telemetry, server key, roles, listen
phase: 3
status: done
size: S
risk: medium
tier: B
human_review: optional
depends_on: [P3-22, P3-23, P3-24, P3-25, P3-27, P3-43]
allowed_paths:
  - apps/api/src/main.ts
  - apps/api/src/boot.ts
  - apps/api/src/app.ts
  - apps/api/test/boot.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/boot.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match test
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 300
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P3-30-boot-wiring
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
- `apps/api/src/config/index.ts` (P3-20), `telemetry/*` (P3-23), `server-key/*` (P3-22), `roles/*` (P3-24), `request-context/*` (P3-25), `outbound/*` (P3-27), `metrics/*` (P3-43)

## Requirements

1. `boot.ts`: `boot(argv): Promise<RunningServer>` — parse `--config <path>` (repeatable, at least
   one required), `loadConfig`, install log sink, `loadServerKey`, then `createApp({ logger,
modules })` where `modules` is the one composition list of the slice: `ConfigModule.forRoot(config)`
   (P3-20), `ServerKeyModule.forRoot(store)` (P3-22), `RequestContextModule` (P3-25),
   `MetricsModule.forRoot(registry)` (P3-43), `OutboundModule` (P3-27) and `buildRoleModules(config)` (P3-24); register the request counter (P3-43,
   `registerRequestCounter(app, registry)`, once), and
   listen on `instance.listen`. Returns `{ app, port, close() }`. This is the only place that
   composes modules; later tickets (P3-32 for storage) add their entry here.
2. Boot order and failure behaviour: a `ConfigError` or key error rejects before any socket is
   opened. `main.ts` logs `boot.failed` with the error class and code (P3-23 `logEvent`), writes the
   `ConfigError` text (dotted key paths and reasons, never values) to `process.stderr` as the
   operator's command-line diagnostic, and exits with code 1. `main.ts` also installs
   `uncaughtException` / `unhandledRejection` handlers that log `process.uncaught` with class and
   code only and exit 1, so Node never prints exception text.
3. `close()` drains in-flight requests and releases the port (used by tests).
4. A hook list `startupChecks` (array of async functions `(ctx: BootContext) => Promise<void>`,
   where `BootContext = { config }` and later tickets extend it) run after config and before
   listen, so the `server_name` lock (P3-32) plugs in without restructuring `boot.ts`; registering
   a check is an edit to the list in `boot.ts` by the ticket that adds it.

## Acceptance criteria

- [x] Boot with the fixture config from P3-20 on port 0 answers health, and `close()` frees the port
- [x] Missing `--config` and a bad config file each reject before listening (port never bound — assert with a probe)
- [x] A failing startup check prevents listening; a 43-character secret in its error text reaches no
      log line
- [x] A request produces no log line and moves the request counter
- [x] No `process.env` read anywhere in `apps/api/src` (grep test)
- [x] Every function, class and schema this ticket exports has a unit test, failure paths included
- [x] `scripts/ai/gate.sh tasks/P3-30-boot-wiring.md` passes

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

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 6: no access log, request counter instead; boot and process errors log constant messages.
The `ConfigError` key paths still go to stderr as a command-line diagnostic (recorded in
`tasks/QUESTIONS.md`).

### 2026-12-23 — Claude Sonnet 5.6 — Executor

Done in `boot.ts`/`main.ts`. Readings: port 0 is outside the config schema, so tests use a free port; key and role errors become `ConfigError` with value-free reasons; extra `bind` entries forward `request` only (not `upgrade`: the realtime ticket must add it); the env grep allows the loader's `delete process.env.*`; `pnpm dev` now needs `--config` (package.json not in scope). The `unhandledRejection` handler has no test that isolates it: Node also routes it to `uncaughtException`.

### 2026-12-23 — Claude Sonnet 5.6 — Reviewer: APPROVE (dc33dc6)

Boot order, error redaction and module composition match the ticket. Edge cases EC-257 to EC-261. The
realtime ticket must forward `upgrade` on the extra `bind` servers.
