---
id: P3-23
title: Logging wired through @moneta/observability
phase: 3
status: blocked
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
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/telemetry.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 350
roadmap: []
claimed_by: codex
branch: task/P3-23-telemetry-wiring
attempts: 0
---

## Goal

Application telemetry of the server carries only constant messages from a fixed list, ids from
`SafeLogContext`, and an error's class and code — never free exception text (INVARIANT #3). Level
and format come from `observability.logging`. There is no access log: request counts are metrics
(P3-43). Error reporting (Sentry) is not part of this ticket: it sends HTTP, which INVARIANT #26
allows only through the outbound client (P3-40 and P3-41 add it later).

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

1. `messages.ts`: the closed list `LOG_MESSAGES` (`boot.started`, `boot.failed`, `boot.stopped`,
   `framework.event`, `process.uncaught`, `request.failed`, `storage.unavailable`) and its type
   `LogMessage`; `describeError(error: unknown): { errorClass, code }` where both values come from
   closed lists (an unknown class is `Error`, an unknown or missing code is `unknown`). It reads no
   `message`, `stack` or `cause` text.
2. `logEvent(level, message: LogMessage, { error?, context? })` is the only logging function
   `apps/api` calls. The written message is the constant, plus the class and code of the error.
   Context keys are those of `SafeLogContext`, and a value that does not have the field's form
   (UUID, non-negative integer, timestamp) is dropped.
3. `MonetaLogger implements LoggerService` (Nest): framework calls pass free text, so it discards
   the text and logs `framework.event` with the class and code of an `Error` argument. The level
   filter and the per-module override (`logging.modules`, keyed by the Nest context name) live
   here. P3-30 does the wiring.
4. `installLogSink(config.observability.logging)`: sets the sink through `setLogSink` with the
   `json` or `text` format; `instance.logging` overrides the shared values. The sink prints the
   entry as given and adds nothing else.
5. Fastify's own request logger is off and there is no access-log line. No `console.*`.

## Acceptance criteria

- [ ] A 43-character base64url secret placed in an exception message, in its `stack`, in a
      `cause` chain, in a custom `name` and `code`, in a Nest logger string argument and in a
      context value appears nowhere in the serialized sink output (both formats)
- [ ] A log call carrying a field outside `SafeLogContext` is dropped before the sink; a
      non-constant message does not typecheck (`@ts-expect-error` test) and is replaced at runtime
- [ ] `format: json` emits one JSON object per line with level, message and context; `text` does not
- [ ] Level filtering and a per-module override work through `MonetaLogger`
- [ ] A request against a test app with this logger produces no log line
- [ ] Every function this ticket exports has a unit test, failure paths included
- [ ] `scripts/ai/gate.sh tasks/P3-23-telemetry-wiring.md` passes

## Out of scope

- Error reporting / Sentry (P3-40 specs the outbound purpose, P3-41 wires it), Prometheus metrics
  and OpenTelemetry tracing (Phase 10)
- Changing `packages/observability` (including widening `SafeLogContext`)

## Open questions

### Which ticket migrates the default request-error logger?

Requirement 2 makes `logEvent` the sole API logging entry point. Requirement 3 defers Nest
wiring to P3-30. Today, `createApp` uses `safeErrorLogger` when the Nest logger is omitted or
disabled. That fallback calls `safeLog` directly and accepts arbitrary exception class names
and uppercase codes. Its source and the tests that assert its legacy output are outside this
ticket's allowed paths. P3-30 currently allows edits to `app.ts`, with the fallback and its
tests outside its scope as well.

- **(A) Migrate the fallback in P3-23.** Rule: “P3-23 may edit
  `apps/api/src/errors/safe-error-logger.ts` and update the affected assertions in
  `apps/api/test/errors.test.ts` via `allow_protected`. With either an omitted or disabled
  Nest logger, request failures log through `logEvent('error', 'request.failed', { error })`
  using the same closed class and code lists as framework logging. P3-30 wires the Nest logger.”
- **(B) Split out the fallback migration.** Rule: “P3-23 delivers the telemetry module and tests
  it through an explicitly supplied Nest logger. A separate migration ticket owns the default
  request-error logger and its existing tests. That migration is a prerequisite for P3-30 and
  must leave `logEvent` as the sole API logging entry point, including when the Nest logger is
  omitted or disabled.”

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a ("scrubbed telemetry").

### 2026-12-22 — Claude — Planner (review round 1)

Dropped Sentry (INVARIANT #26: it would send HTTP outside the outbound client); P3-40 / P3-41 add it
through `OutboundClient`. The access log keeps its fields in the message because `SafeLogContext`
is closed. The level filter moved into `MonetaLogger`.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 6: constant messages from a fixed list, error class and code only, secret-injection test
on the serialized sink; the access-log line and `registerAccessLog` are removed (INVARIANT #3 as
written; the human may widen it later, `tasks/QUESTIONS.md`).

### 2026-12-22 — Executor

Read AGENTS.md INVARIANTS #3, #25 and #26, the session protocol in
`docs/ai-workflow.md`, `tasks/README.md`, `docs/configuration.md` sections
`observability` and Per-instance file, and `docs/server.md` Deployment (Logging).
Read `packages/observability/src/logger.ts` and `redact.ts`, the API app factory
and config module, and traced the default error path through `error.filter.ts`,
`safe-error-logger.ts` and `errors.test.ts`. Checked P3-30's proposed wiring and scope.
Blocked on the scope decision above. Implementation and gate runs are pending that decision.
