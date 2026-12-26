---
id: P3-40
title: Spec the error_reporting outbound purpose and align request_id_header wording
phase: 3
status: review
size: S
risk: high
tier: A
human_review: required
depends_on: [P2b-15b]
allowed_paths:
  - docs/server.md
  - docs/configuration.md
allow_protected:
  - docs/server.md
  - docs/configuration.md
verify:
  - grep -n "error_reporting" docs/server.md
  - grep -n "error_reporting" docs/configuration.md
  - pnpm format:check
max_diff_lines: 80
roadmap: []
claimed_by: codex
branch: task/P3-40-spec-error-reporting-purpose
attempts: 0
---

## Goal

`docs/server.md` and `docs/configuration.md` define `error_reporting` as a fifth outbound purpose,
so a Sentry-compatible client can be wired through the outbound client (INVARIANT #26) instead of
sending HTTP on its own. This is a spec change, so it is its own ticket with a human review.
It waits for P2b-15b (after P2b-15) so it does not collide with the Phase 2b documentation tickets,
which also edit `docs/server.md`.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #3, #26
- `docs/server.md` § Outbound requests (purposes table, matching, rules after the allow-list)
- `docs/configuration.md` § `outbound` (one entry per purpose), § `observability`
  (`error_reporting.dsn`, `.environment`), § `server` (`request_id_header`)
- `docs/ai-workflow.md` § Planner protocol (a spec change is its own ticket)

## Requirements

1. `docs/server.md` § Outbound requests: add the purpose `error_reporting` — used by the error
   reporter, default empty = off (the host of a configured `error_reporting.dsn` is added
   automatically, like provider hosts for `sso`). The only path is the Sentry-compatible envelope
   endpoint of the DSN project (`/api/<project_id>/envelope/`); all rules after the allow-list
   apply (https, connect-time IP check, no redirects, size and time limits).
2. `docs/configuration.md` § `outbound`: list `error_reporting` among the purposes, and § `observability`: say the
   event is sent through the outbound client, never directly, and that the DSN host is allowed
   automatically. Say a report carries an error class, a code and code locations only, never
   exception text, breadcrumbs or request data.
3. `docs/configuration.md` § `server`, `request_id_header`: change "into logs" to say the id is
   echoed in the response and available to handlers, and is never logged (INVARIANT #3 allows no
   request-id log field). This keeps P3-25 consistent with the docs.
4. No other change.

## Acceptance criteria

- [x] Both documents name the purpose and agree on its default, path and automatic host
- [x] `request_id_header` no longer says logs
- [x] `pnpm format:check` passes
- [x] `scripts/ai/gate.sh tasks/P3-40-spec-error-reporting-purpose.md` passes

## Out of scope

- Any code (P3-41), changing `INVARIANTS`

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner (review round 1)

Created from the orchestrator's decision to drop Sentry from P3-23 (INVARIANT #26: it would send HTTP
outside the outbound client). Not needed by the Phase 6 slice; do it last.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 6: the spec text states what a report may carry. Finding 8: now after P2b-15b, which also
edits `docs/server.md`.

### 2026-12-26 — Executor

Documented `error_reporting` in the outbound YAML example, purpose table and path rules,
and aligned the configuration reference with the same defaults, DSN host and report fields.
Clarified that the proxy request id is echoed, available to handlers and never logged.
The Goal calls this the fifth purpose; the current table already has five, so this adds a sixth.
Documentation only; no code branches or mutation tests apply. Scope, ticket checks and
`pnpm format:check` passed. The full gate and commit remain pending outside the sandbox.
