---
id: P3-49
title: Apply cors.allowed_origins to the client API
phase: 3
status: done
size: S
risk: medium
tier: B
human_review: optional
depends_on: [P3-24, P3-25, P3-29]
allowed_paths:
  - apps/api/package.json
  - pnpm-lock.yaml
  - apps/api/src/cors/*
  - apps/api/src/app.ts
  - apps/api/src/boot.ts
  - apps/api/src/request-context/*
  - apps/api/src/config/sections/tasks.ts
  - apps/api/test/cors.test.ts
allow_protected: []
verify:
  - test -s apps/api/test/cors.test.ts
  - pnpm -F @moneta/api exec vitest run test/cors.test.ts test/discovery.test.ts test/request-context.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
max_diff_lines: 400
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P3-49-cors
attempts: 0
---

## Goal

A web client served from an origin listed in `cors.allowed_origins` can call the API from a browser.
Today the key is parsed and then ignored, so every cross-origin call fails.

## Context

- `AGENTS.md` — INVARIANTS #18, #22, #23, #25
- `docs/configuration.md` § `tasks`, `cors`, § `server` (`disabled`)
- `docs/identity-and-auth.md` (DPoP headers the client sends and reads), `docs/server.md` § Configuration
- `tasks/P3-29-discovery-endpoint.md` § Decisions (discovery answers `*`); EC-192 in `tasks/EDGE-CASES.md`
- `apps/api/src/app.ts`, `boot.ts`, `request-context/hooks.ts`, `roles/check-route-ownership.ts`

## Requirements

1. Use `@fastify/cors` (MIT, already in the pnpm store), registered before the routes and the maintenance hook.
2. An origin gets CORS headers only by exact match with an entry. No entry means no CORS header at all. Never
   reflect an unlisted origin and never send `Access-Control-Allow-Credentials`: tokens travel in headers.
3. Allow the request headers the documented client API needs (`Authorization`, `DPoP`, `Content-Type`, and any
   other one the specs name) and expose the response headers a browser client must read, `DPoP-Nonce` included.
   List them once, with the spec that names each in the Log.
4. `Vary: Origin` is set, and a preflight needs no authentication.
5. During maintenance a preflight from a listed origin succeeds and the 503 carries the CORS headers, so the
   client can read `disabled_message` (closes EC-192). An unlisted origin learns nothing new.
6. Discovery keeps `Access-Control-Allow-Origin: *` exactly once, whatever the origin.
7. The config refuses an entry that is not a bare origin: `*`, `null`, a path, a trailing slash, a query.

## Acceptance criteria

- [x] Tests on the real app cover a listed and an unlisted origin, a preflight, a simple request, an error
      response, maintenance, an empty list, and discovery with one single `*` header
- [x] A lookalike origin (`https://app.example.com.evil.test`, another port or scheme) is refused
- [x] The app still boots with one role selected (route ownership check)
- [x] Existing tests are unchanged
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-49-cors.md` passes

## Out of scope

- Reload on SIGHUP, WebSocket origin checks (Phase 3d), the login pages of the API host

## Open questions

_None._

## Log

### 2026-12-24 — Claude Opus 5.6 — Planner

Found while P2b-15b described the unversioned routes: `corsSchema` has no reader in `apps/api/src`.

### 2026-12-24 — claude-sonnet-5-6 — Executor

`GATE_BASE=develop scripts/ai/gate.sh` passed on the first run. 13 hand mutations each failed `test/cors.test.ts`.

- `src/cors/register-cors.ts`, registered by `RequestContextModule` between the request id hook and the
  maintenance guard. An `origin` function (plugin 11.4.3): with an array the plugin still sends
  `Allow-Methods`, `Allow-Headers` and `Expose-Headers` to unlisted origins. With an empty list it is not registered.
- Request headers: `Authorization`, `DPoP` (`client-api.md` § Conventions, `identity-and-auth.md` § DPoP),
  `Content-Type` (JSON bodies, `application/octet-stream` of `media.localPut` in `client-api.md` § Media).
- Exposed: `DPoP-Nonce` (`client-api.md` § Conventions), `Retry-After` (`sync-protocol.md` § Errors).
  `x-request-id` is not exposed: no spec has a client read it.
- Methods: `GET, HEAD, POST, PUT, DELETE`, as in `spec/client-api.v1.openapi.json`.
- An entry must be `http(s)` and equal to its own `URL.origin`, without `*`. A custom scheme (a possible
  `app://` desktop origin) is refused; the desktop ticket must decide it.
- Kept from the plugin defaults: `hook: onRequest`, `strictPreflight` (a listed origin's preflight without
  `Access-Control-Request-Method` is 400). `Vary: Origin` is on every response when the list is not empty.
- Discovery keeps one `*` because its handler overwrites the plugin's header; it also carries `Vary` and,
  for a listed origin, `Expose-Headers`. Bad URLs (`frameworkErrors`) skip all hooks, so they have no CORS header.
- EC-192 is closed; `tasks/EDGE-CASES.md` is outside `allowed_paths`, so its row still says open.

### 2026-12-24 — Claude Opus 5.6 — Reviewer: APPROVE (219d71b)

Not the executor. Gate passes; three own mutations fail the tests. The seven readings are accepted. EC-319, EC-320 noted.
