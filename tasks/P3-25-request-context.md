---
id: P3-25
title: Request context: trusted-proxy client IP, request id, maintenance switch
phase: 3
status: review
size: S
risk: medium
tier: B
human_review: optional
depends_on: [P3-16, P3-20, P3-24]
allowed_paths:
  - apps/api/src/request-context/*
  - apps/api/test/request-context.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/request-context.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 350
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P3-25-request-context
attempts: 2
---

## Goal

Three small pieces every endpoint relies on: the real client IP through `trusted_proxies`, a
request id for the response, and the `server.disabled` maintenance switch.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #3 (the log allow-list is closed), #23
- `docs/configuration.md` § `server` (`disabled`, `disabled_message`, `trusted_proxies`, `request_id_header`)
- `docs/sync-protocol.md` § Errors (the `disabled` error, status 503, `Retry-After`) — use its exact JSON error shape
- `apps/api/src/app.ts`, `health/` (P3-16), `apps/api/src/roles/unversioned.ts` (P3-24),
  `apps/api/src/config/config.module.ts` (P3-20)

## Requirements

1. `resolveClientIp(request, trustedProxies)`: `X-Forwarded-For` / `X-Forwarded-Proto` are honoured
   only when the socket peer is inside a trusted CIDR, walking the chain right to left to the first
   untrusted address; otherwise the socket address. IPv4-mapped IPv6 normalised.
2. Request id: taken from `server.request_id_header` when set and well-formed (printable ASCII,
   at most 64 characters), else generated; available to handlers as a request-scoped value and
   echoed in the `X-Request-Id` response header. It is **never** put into log context or the log
   message: INVARIANT #3 limits log fields to a closed list that has no request id, and this
   ticket does not widen it (see Decisions).
3. Maintenance guard: when `disabled` is true every request except those in `MAINTENANCE_EXEMPT`
   gets `503` with the documented error body, `disabled_message` and `Retry-After`.
   `MAINTENANCE_EXEMPT` is built from the P3-24 constants `HEALTH_PATH` and `DISCOVERY_PATH`
   (nothing registers into it later).
4. `RequestContextModule`: a global module providing the guard and the request-id hook, reading
   config through `@Inject(CONFIG)` (P3-20). The boot (P3-30) passes it to `createApp({ modules })`.

## Acceptance criteria

- [x] Spoofed `X-Forwarded-For` from an untrusted peer is ignored; from a trusted proxy it is used; a two-proxy chain resolves to the first untrusted hop
- [x] Request id: header accepted, over-long or non-ASCII header replaced by a generated id; the
      id is in the response header and in no log output (capture the sink during a request)
- [x] `disabled: true` → 503 body with `disabled_message` and `Retry-After`; health and a fixture
      route at `DISCOVERY_PATH` still answer; any other route gets the 503
- [x] Every function, class and schema this ticket exports has a unit test, failure paths included
- [x] `scripts/ai/gate.sh tasks/P3-25-request-context.md` passes

## Out of scope

- Rate limiting (3i); reload of `disabled` without restart (needs the SIGHUP work)

## Open questions

_None._

## Decisions

- `docs/configuration.md` § `server` describes `request_id_header` as carrying the id "into logs",
  which INVARIANT #3 does not allow (closed field list). Orchestrator decision (recorded in
  `tasks/QUESTIONS.md`, plan-3): keep the log allow-list closed; the id is a response header and a
  request-scoped value only.
- Revisit if: INVARIANT #3 gains a request-id field (then also P3-23's access log); the wording of
  `docs/configuration.md` should then stay and this ticket gains a log use.

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a.

### 2026-12-22 — Claude — Planner (review round 1)

Request id no longer goes into logs. Maintenance exemptions come from P3-24 constants; added `RequestContextModule`.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 9: `--fail-if-no-match` on verify; export tests required.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Done; gate passes. Fastify `onRequest` hooks (not a Nest guard), so unmatched routes get 503 too; malformed URLs still answer 400 from `app.ts` `frameworkErrors` (outside `allowed_paths`), with no request id.
Readings: `Retry-After` is a fixed 300 s; the id header is accepted from any peer (not only trusted proxies); generated ids are UUIDv7 from `@moneta/schema`; exemption matches the route template.
IP: an unreadable XFF entry (port, zone) stops at the last trusted hop; an all-trusted chain gives its leftmost; no IP (Unix socket, `instance.listen.path`) gives `undefined`, so a proxy there cannot be trusted yet.
`resolveClientProto` (added for `X-Forwarded-Proto`) takes the last value only.
