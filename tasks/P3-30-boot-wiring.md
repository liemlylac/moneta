---
id: P3-30
title: Boot sequence: config, telemetry, server key, roles, listen
phase: 3
status: todo
size: S
risk: medium
tier: B
human_review: optional
depends_on: [P3-22, P3-23, P3-24, P3-25]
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
- `apps/api/src/config/index.ts` (P3-20), `telemetry/*` (P3-23), `server-key/*` (P3-22), `roles/*` (P3-24), `request-context/*` (P3-25), `outbound/*` (if merged)

## Requirements

1. `boot.ts`: `boot(argv): Promise<RunningServer>` — parse `--config <path>` (repeatable, at least
   one required), `loadConfig`, install log sink and error reporting, `loadServerKey`,
   `createApp` with logger, access log, request-context guard and role modules, listen on
   `instance.listen`. Returns `{ app, port, close() }`.
2. Boot order and failure behaviour: a `ConfigError` or key error prints one scrubbed message via
   `safeLog` and rejects before any socket is opened; `main.ts` turns that into exit code 1.
3. `close()` drains in-flight requests and releases the port (used by tests).
4. A hook list `startupChecks` (array of async functions run after config and before listen) so
   the `server_name` lock (P3-32) and migrations (P3-37) plug in without editing `boot.ts`.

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
