---
id: P3-47
title: Allow the operational log fields of INVARIANT #3
phase: 3
status: review
size: S
risk: medium
tier: B
human_review: required
depends_on: [P3-20]
allowed_paths:
  - packages/observability/src/*
  - packages/observability/test/*
  - docs/server.md
  - apps/api/src/telemetry/log-event.ts
  - apps/api/test/telemetry.test.ts
allow_protected:
  - docs/server.md
  - packages/observability/test/*
  - apps/api/test/telemetry.test.ts
verify:
  - pnpm -F @moneta/observability test
max_diff_lines: 360
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P3-47-operational-log-fields-wip
attempts: 0
---

## Goal

`safeLog()` accepts the operational fields the human allowed, and still nothing about user data,
passwords, secrets or tokens.

## Context

- `AGENTS.md` INVARIANT #3 (amended 2026-12-22); `packages/observability/src/redact.ts`
- `docs/server.md` § Outbound requests, Logging

## Requirements

1. Add exactly `method`, `route`, `status`, `duration_ms`, `purpose`, `reason` to the allow-list.
2. Validate values, not only names; a value that fails is dropped: `method` is an HTTP method, `route`
   has no `?`, `#` or scheme, `status` is 100..599, `duration_ms` is a finite number of at least 0,
   `purpose` and `reason` match `^[a-z][a-z0-9_.]*$` and are at most 64 characters.
3. `docs/server.md`: an outbound call is logged with `purpose`, `status`, `duration_ms`, `reason`; the
   host is not logged. The Logging bullet refers to the amended list.
4. `apps/api/src/telemetry/log-event.ts` (P3-23) maps every safe field to a Zod schema: extend it for the
   new fields with the same rules, exported once from `@moneta/observability` where that is possible.
5. Existing tests change only where they pin the old list.

## Out of scope

- Emitting access or outbound log lines (a follow-up of P3-23 and P3-27, which stay metrics only)

## Acceptance criteria

- [x] A URL with a query string, a token-like `reason` and free text are dropped
- [x] Names such as `password`, `token`, `amount`, `url`, `host` and `body` are still dropped

- [x] Every new or changed export has a unit test, failure paths included
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-47-operational-log-fields.md` passes

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.6 — Planner

Created from the human's answers of 2026-12-22 (`tasks/QUESTIONS.md` § Answered).

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Added the six fields with value rules in `redact.ts`, exported once as `SAFE_LOG_VALUE_RULES`;
`log-event.ts` wraps the same predicates in `z.custom` (observability has no Zod dependency and its
`package.json` is outside `allowed_paths`). `docs/server.md` updated. Gate passes. Work is on the
`-wip` branch because the claim branch is checked out in another worktree.

Readings beyond the ticket text, for the reviewer:

- `route` must start with a single `/`, use template characters only (`A-Za-z0-9_.~:*{}/-`) and be at
  most 256 characters. Without this, free text and `//host/path` would pass.
- `purpose`, `reason` and each `route` segment are also dropped when `scrubString` would alter them, so
  a 64-character hex token does not pass the shape rule.
- `method` is the upper-case RFC 9110 methods plus `PATCH`; `status` must be an integer.
- A shorter lower-case token still matches the `purpose` / `reason` shape: the rule cannot tell it from
  an error code.
- Replacing a Zod rule in `log-event.ts` with a looser one is not observable by a test, because
  `safeLog()` applies the same predicates again.
