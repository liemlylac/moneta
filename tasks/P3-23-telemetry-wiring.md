---
id: P3-23
title: Logging and error reporting wired through @moneta/observability
phase: 3
status: todo
size: S
risk: medium
tier: B
human_review: optional
depends_on: [P3-16, P3-20]
allowed_paths:
  - apps/api/package.json
  - apps/api/src/telemetry/*
  - apps/api/test/telemetry.test.ts
  - pnpm-lock.yaml
allow_protected: []
verify:
  - pnpm -F @moneta/api exec vitest run test/telemetry.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
  - pnpm lint
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Every log line and error report of the server goes through the scrubbers of
`@moneta/observability`; the level and format come from `observability.*` in the config.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #3, #25
- `docs/configuration.md` § `observability`, § Per-instance file (`instance.logging` overrides)
- `docs/server.md` § Deployment (Logging)
- `packages/observability/src/logger.ts`, `redact.ts`, `sentry.ts` — `safeLog`, `setLogSink`, `scrubEvent`, `createSentryOptions`
- `apps/api/src/app.ts` (P3-16)

## Requirements

1. `MonetaLogger implements LoggerService` (Nest): forwards to `safeLog()` only; `createApp`
   (P3-16 option `logger`) takes it so framework logs are scrubbed too. P3-30 does the wiring.
2. `installLogSink(config.observability.logging)`: sets the sink through `setLogSink` with the
   `json` or `text` format and the level filter (`modules` overrides by Nest context name);
   `instance.logging` overrides the shared values.
3. `initErrorReporting(config.observability.error_reporting)`: does nothing when `dsn` is `null`;
   otherwise initialises `@sentry/node` with the options from `createSentryOptions` so
   `beforeSend` / `beforeBreadcrumb` are the scrubbers. Request bodies are never attached.
4. Fastify's own request logger is off; `registerAccessLog(app)` adds one access-log line per
   request through `safeLog()` with
   method, route template, status and duration only (no query string, no headers, no client IP).
5. No `console.*` anywhere (lint enforces).

## Acceptance criteria

- [ ] A log call carrying a field outside `SafeLogContext` is dropped or redacted by the sink (reuse an existing redaction case)
- [ ] `format: json` emits one JSON object per line with level, message and context; `text` does not
- [ ] Level filtering and a per-module override work
- [ ] With a `dsn`, the options passed to the Sentry init have the scrubbing hooks (inject a fake init; assert the hook strips a fake payload field); with `dsn: null` init is not called
- [ ] The access-log line for `GET /x?token=secret` contains neither `token` nor `secret`
- [ ] `scripts/ai/gate.sh tasks/P3-23-telemetry-wiring.md` passes

## Out of scope

- Prometheus metrics and OpenTelemetry tracing (Phase 10)
- Changing `packages/observability`

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a ("scrubbed telemetry").
