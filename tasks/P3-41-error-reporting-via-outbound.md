---
id: P3-41
title: Error reporting through OutboundClient with a custom Sentry-compatible transport
phase: 3
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-40, P3-27, P3-23, P3-32, P3-43, P3-37]
allowed_paths:
  - apps/api/package.json
  - apps/api/src/telemetry/error-reporting.ts
  - apps/api/src/telemetry/index.ts
  - apps/api/src/config/sections/outbound.ts
  - apps/api/src/outbound/purposes.ts
  - apps/api/src/boot.ts
  - apps/api/test/telemetry-error-reporting.test.ts
  - apps/api/test/boot-error-reporting.test.ts
  - apps/api/test/config/core-sections.test.ts
  - apps/api/test/outbound/allowlist.test.ts
  - pnpm-lock.yaml
allow_protected:
  - apps/api/test/config/core-sections.test.ts
  - apps/api/test/outbound/allowlist.test.ts
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/telemetry-error-reporting.test.ts test/boot-error-reporting.test.ts test/config test/outbound --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match test
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 500
roadmap: []
claimed_by: codex
branch: task/P3-41-error-reporting-via-outbound
attempts: 0
---

## Goal

When `observability.error_reporting.dsn` is set, errors are reported to a Sentry-compatible
endpoint as class, code and code locations only (no free text), and sent only through `OutboundClient` under the `error_reporting` purpose
(INVARIANT #26). With `dsn: null` nothing is initialised.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #3, #26
- `docs/server.md` § Outbound requests and `docs/configuration.md` § `outbound`, § `observability`
  (as amended by P3-40)
- `packages/observability/src/sentry.ts` — `createSentryOptions`, `scrubEvent`, `scrubBreadcrumb`
  (no SDK import; each app calls `init` itself)
- `apps/api/src/outbound/*` (P3-27), `apps/api/src/config/sections/outbound.ts` (P3-17),
  `apps/api/src/boot.ts` (P3-30, P3-32)
- Research first: verify against the Sentry JavaScript SDK documentation how to build a client with
  a custom `transport` (for example `createTransport` from `@sentry/core`, or `@sentry/node` with
  `transport` and no default integrations that open sockets), the envelope format, and how to
  disable the SDK's own HTTP instrumentation. Compare `@sentry/node` against `@sentry/core` alone
  and record the choice in the Log. Use the vendor docs, not memory.

## Requirements

1. Add the `error_reporting` purpose to the closed purpose list (`outbound.ts` and `purposes.ts`),
   with the DSN host added automatically to its allow-list and the envelope path
   (`/api/<project_id>/envelope/`) as the only allowed path. The existing tests of P3-17 and P3-26
   may be touched only to extend their purpose lists (hence `allow_protected` for those two files).
2. `error-reporting.ts`: `initErrorReporting(config, outboundClient)` does nothing when `dsn` is
   `null`; otherwise it initialises the SDK with the options from `createSentryOptions` (so
   `beforeSend` and `beforeBreadcrumb` are the scrubbers), no default integrations that make
   requests, request bodies never attached, and a custom transport whose send function calls
   `outboundClient.request({ purpose: 'error_reporting', expectedPath, … })`. A refusal or failure of
   the call is dropped by the transport as "not delivered" through the SDK's own contract (a
   reporting failure must not crash a request); it is counted, not retried here.
3. The event is built from an allow-list, after `scrubEvent`: exception `type` = the class and
   `value` = the code from `describeError` (P3-23) for the error and each `cause`; stack frames
   keep file, function, line and column, parsed only after the `name: message` header is removed
   (a stack that does not start with it is dropped whole); no message, breadcrumbs
   (`maxBreadcrumbs: 0` and `beforeBreadcrumb` returns `null`), `extra`, `contexts`, `tags`,
   `user` or `request`. A dropped or refused report increments a counter (P3-43); nothing is logged.
4. `boot.ts` calls it after the outbound client exists. No `fetch`, `undici` or `node:http` import
   anywhere new (P3-28 lint stays green).

## Acceptance criteria

- [ ] With a `dsn`, a captured error is delivered by a test double of `OutboundClient` with purpose
      `error_reporting` and the envelope path
- [ ] A 43-character base64url secret pushed through the exception message (also multi-line, shaped
      like a stack frame), a breadcrumb, a `cause` chain, `name`, `code` and custom properties is
      absent from the serialized envelope bytes handed to `OutboundClient`
- [ ] With `dsn: null` the SDK init is not called
- [ ] The DSN host is allowed automatically; another host for that purpose is refused
- [ ] A refused or failing outbound call does not throw into the caller
- [ ] No new direct HTTP import (lint) and no socket opened by the SDK (test with a connection counter)
- [ ] Every function, class and schema this ticket exports has a unit test, failure paths included
- [ ] `scripts/ai/gate.sh tasks/P3-41-error-reporting-via-outbound.md` passes

## Out of scope

- Tracing and metrics (Phase 10), changing `packages/observability`

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner (review round 1)

Created from the orchestrator's decision to drop Sentry from P3-23 and wire it later through the
outbound client. Low priority for the Phase 6 slice; do it after P3-40.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 6: reports carry class and code only, with a secret-injection test on the serialized
envelope; drops are counted, not logged. Finding 8: after P3-37 (`apps/api/package.json`, lockfile).
