---
id: P3-25
title: Request context: trusted-proxy client IP, request id, maintenance switch
phase: 3
status: todo
size: S
risk: medium
tier: B
human_review: optional
depends_on: [P3-16, P3-20]
allowed_paths:
  - apps/api/src/request-context/*
  - apps/api/test/request-context.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api exec vitest run test/request-context.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
  - pnpm lint
max_diff_lines: 350
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Three small pieces every endpoint relies on: the real client IP through `trusted_proxies`, a
request id carried into logs, and the `server.disabled` maintenance switch.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #3, #23
- `docs/configuration.md` § `server` (`disabled`, `disabled_message`, `trusted_proxies`, `request_id_header`)
- `docs/sync-protocol.md` § Errors (the `disabled` error, status 503, `Retry-After`) — use its exact JSON error shape
- `apps/api/src/app.ts`, `health/` (P3-16)

## Requirements

1. `resolveClientIp(request, trustedProxies)`: `X-Forwarded-For` / `X-Forwarded-Proto` are honoured
   only when the socket peer is inside a trusted CIDR, walking the chain right to left to the first
   untrusted address; otherwise the socket address. IPv4-mapped IPv6 normalised.
2. Request id: taken from `server.request_id_header` when set and well-formed (printable ASCII,
   at most 64 characters), else generated; available to handlers and put in the log context as a
   field already allowed by `SafeLogContext` or via a P3-23 context extension (do not edit
   `packages/observability`; if a new field is needed, block with a question).
3. Maintenance guard: when `disabled` is true every request except health and discovery gets
   `503` with the documented error body, `disabled_message` and `Retry-After`. Health and
   discovery are identified by an exported `MAINTENANCE_EXEMPT` list of route templates (P3-29
   registers the discovery path).

## Acceptance criteria

- [ ] Spoofed `X-Forwarded-For` from an untrusted peer is ignored; from a trusted proxy it is used; a two-proxy chain resolves to the first untrusted hop
- [ ] Request id: header accepted, over-long or non-ASCII header replaced by a generated id
- [ ] `disabled: true` → 503 body with `disabled_message`; health still 200
- [ ] `scripts/ai/gate.sh tasks/P3-25-request-context.md` passes

## Out of scope

- Rate limiting (3i); reload of `disabled` without restart (needs the SIGHUP work)

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a.
