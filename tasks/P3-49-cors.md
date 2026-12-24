---
id: P3-49
title: Apply cors.allowed_origins to the client API
phase: 3
status: in-progress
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

- [ ] Tests on the real app cover a listed and an unlisted origin, a preflight, a simple request, an error
      response, maintenance, an empty list, and discovery with one single `*` header
- [ ] A lookalike origin (`https://app.example.com.evil.test`, another port or scheme) is refused
- [ ] The app still boots with one role selected (route ownership check)
- [ ] Existing tests are unchanged
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-49-cors.md` passes

## Out of scope

- Reload on SIGHUP, WebSocket origin checks (Phase 3d), the login pages of the API host

## Open questions

_None._

## Log

### 2026-12-24 — Claude Opus 5.6 — Planner

Found while P2b-15b described the unversioned routes: `corsSchema` has no reader in `apps/api/src`.
