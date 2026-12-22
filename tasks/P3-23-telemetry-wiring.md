---
id: P3-23
title: Logging wired through @moneta/observability
phase: 3
status: todo
size: S
risk: medium
tier: B
human_review: optional
depends_on: [P3-16, P3-20]
allowed_paths:
  - apps/api/src/telemetry/*
  - apps/api/test/telemetry.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api exec vitest run test/telemetry.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
  - pnpm lint
max_diff_lines: 350
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Every log line of the server goes through the scrubbers of `@moneta/observability`; the level
and format come from `observability.logging` in the config. Error reporting (Sentry) is not part
of this ticket: it sends HTTP, which INVARIANT #26 allows only through the outbound client
(P3-40 and P3-41 add it later).

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #3, #25, #26
- `docs/configuration.md` § `observability`, § Per-instance file (`instance.logging` overrides)
- `docs/server.md` § Deployment (Logging)
- `packages/observability/src/logger.ts`, `redact.ts` — `safeLog`, `setLogSink`, `SafeLogContext`
  (a closed allow-list: `record_id`, `space_id`, `seq`, `epoch`, `device_id`, `author_device_id`,
  `timestamp`, v1 names), `scrubString`
- `apps/api/src/app.ts` (P3-16), `apps/api/src/config/config.module.ts` (P3-20)

## Requirements

1. `MonetaLogger implements LoggerService` (Nest): forwards to `safeLog()` only; `createApp`
   (P3-16 option `logger`) takes it so framework logs are scrubbed too. The level filter and the
   per-module override (`logging.modules`, keyed by the Nest context name) live here, because the
   sink only receives `{ level, message, context }` and has no module name. P3-30 does the wiring.
2. `installLogSink(config.observability.logging)`: sets the sink through `setLogSink` with the
   `json` or `text` format; `instance.logging` overrides the shared values. The sink prints the
   entry as given (`level`, `message`, the already redacted `context`) and adds nothing else.
3. Fastify's own request logger is off; `registerAccessLog(app)` adds one access-log line per
   request through `safeLog()`. `SafeLogContext` is a closed allow-list and
   `packages/observability` is out of scope, so the line carries method, route template, status
   and duration in the **message** (`GET /_moneta/health 200 3ms`), never as context fields. No
   query string, no headers, no client IP, no request id (see P3-25).
4. No `console.*` anywhere (lint enforces).

## Acceptance criteria

- [ ] A log call carrying a field outside `SafeLogContext` is dropped or redacted before the sink
      (reuse an existing redaction case)
- [ ] `format: json` emits one JSON object per line with level, message and context; `text` does not
- [ ] Level filtering and a per-module override work through `MonetaLogger`
- [ ] The access-log line for `GET /x?token=secret` contains neither `token` nor `secret`, and
      its context is empty
- [ ] `scripts/ai/gate.sh tasks/P3-23-telemetry-wiring.md` passes

## Out of scope

- Error reporting / Sentry (P3-40 specs the outbound purpose, P3-41 wires it), Prometheus metrics
  and OpenTelemetry tracing (Phase 10)
- Changing `packages/observability` (including widening `SafeLogContext`)

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a ("scrubbed telemetry").

### 2026-12-22 — Claude — Planner (review round 1)

Dropped Sentry (INVARIANT #26: it would send HTTP outside the outbound client); P3-40 / P3-41 add it
through `OutboundClient`. The access log keeps its fields in the message because `SafeLogContext`
is closed. The level filter moved into `MonetaLogger`.
