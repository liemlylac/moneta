---
id: P3-27
title: Outbound HTTP client: connect-time IP check, no redirects, limits, back-off
phase: 3
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-26, P3-23]
allowed_paths:
  - apps/api/package.json
  - apps/api/src/outbound/client.ts
  - apps/api/src/outbound/agent.ts
  - apps/api/src/outbound/backoff.ts
  - apps/api/src/outbound/index.ts
  - apps/api/src/outbound/outbound.module.ts
  - apps/api/test/outbound/client.test.ts
  - apps/api/test/outbound/agent.test.ts
  - apps/api/test/outbound/backoff.test.ts
  - pnpm-lock.yaml
allow_protected: []
verify:
  - pnpm -F @moneta/api exec vitest run test/outbound --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
  - pnpm lint
max_diff_lines: 650
roadmap:
  - 3a outbound HTTP client with per-purpose allow-lists (`outbound.*`), IP-range checks at connect time, no redirects
claimed_by:
branch:
attempts: 0
---

## Goal

The one client through which `apps/api` calls another host (INVARIANT #26): a call needs a
declared purpose, is refused before any connection unless the host is on that purpose's
allow-list, checks the resolved IP at connection time, follows no redirects and is bounded in
time and size.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #3, #20, #26
- `docs/server.md` § Outbound requests (all of it), § Push gateway § Which pushers a server accepts
- `docs/configuration.md` § `outbound` (`timeout`, `proxy`), § `push` (`timeout`, `retry`)
- `apps/api/src/outbound/allowlist.ts`, `ip-ranges.ts` (P3-26), `apps/api/src/telemetry/*` (P3-23)
- Research first: compare Node approaches to connect-time IP validation — an undici `Agent` with a
  custom `connect.lookup`, `request-filtering-agent`, Synapse's `BlacklistingReactorWrapper`, and
  Node `net.BlockList` — and how each handles DNS rebinding, multiple A records, happy eyeballs
  and an HTTP proxy. Record the comparison and the choice in the Log; verify undici's behaviour
  against its own docs.

## Requirements

1. `OutboundClient.request({ purpose, url, method, headers, body, expectedPath })`; the caller
   states the exact path the spec defines (for example `/_moneta/push/v1/notify`); a different
   path is refused (`path_not_allowed`). Result carries status, headers and a body capped at
   `max_response_bytes` (default 1 MiB, option per call) — larger is an error, not a truncation.
2. Policy check from P3-26 before anything else; a refusal is a typed `OutboundRefusedError`
   with the reason, raised before DNS resolution.
3. Connection: a custom lookup resolves the name, drops nothing silently — if **any** returned
   address is blocked (and not lifted by the purpose's `allow_private_networks`) the call fails,
   so a mixed answer cannot be used to rebind; the address that was checked is the one connected
   to (no second resolution). Applies to every redirect-free request and to proxy-less setups; with
   `outbound.proxy` set the proxy is connected and the allow-list still applies by host.
4. Redirects (3xx) are never followed; a 3xx is returned as a response with `redirected: true`
   and callers treat it as failure.
5. `purpose` timeout from config; per-destination-host back-off state (`backoff.ts`: doubling
   from `push.retry.backoff`, capped, reset on success) so one slow host does not delay others;
   the client exposes `isBackingOff(host)` instead of sleeping.
6. Each call logs purpose, host and status (or the refusal reason) through `safeLog` — no URL path
   query, no headers, no body (INVARIANT #3).
7. `OutboundModule` provides the client by injection token; nothing else in `apps/api` imports
   `undici`, `node:http(s)` or calls `fetch` (P3-28 enforces it).

## Acceptance criteria

- [ ] Against a local HTTPS test server: allowed host + `allow_private_networks: [127.0.0.0/8]` succeeds; the same without the CIDR is refused with `blocked_address`
- [ ] DNS rebinding test with an injected resolver: first answer public, second private → refused; a mixed answer (public + private) → refused
- [ ] 301/302/307 are not followed; the second request is never made (server request counter)
- [ ] Response over the cap fails; a slow response past `timeout` fails and starts back-off for that host only
- [ ] A refused call never opens a socket (server connection counter stays 0) and never resolves DNS
- [ ] Logs contain purpose, host and status and nothing from the URL query or body
- [ ] `scripts/ai/gate.sh tasks/P3-27-outbound-client.md` passes

## Out of scope

- Callers (pusher registration check, `push_delivery`, JWKS, captcha) — later tickets
- Retry scheduling (the queue consumers own it)
- Federation signing (Phase 11)

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a. Tier A / human review: SSRF and DNS-rebinding defences.
