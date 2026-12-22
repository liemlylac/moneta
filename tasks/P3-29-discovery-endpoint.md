---
id: P3-29
title: Discovery endpoint /.well-known/moneta/server on the generic role
phase: 3
status: todo
size: S
risk: medium
tier: B
human_review: optional
depends_on: [P2b-13, P3-22, P3-24, P3-25]
allowed_paths:
  - apps/api/package.json
  - apps/api/src/discovery/*
  - apps/api/test/discovery.test.ts
  - pnpm-lock.yaml
allow_protected: []
verify:
  - pnpm -F @moneta/api exec vitest run test/discovery.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
  - pnpm lint
max_diff_lines: 350
roadmap:
  - 3a discovery endpoint, server key
claimed_by:
branch:
attempts: 0
---

## Goal

`GET /.well-known/moneta/server` returns the discovery document built from the config and the
server key, shaped by the `@moneta/protocol` DTO, so a client can find the API base, the
registration policy and the key to pin.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #18, #23, #25
- `docs/identity-and-auth.md` § Discovery and self-hosting, § Discovery document (fields and capability registry)
- `docs/configuration.md` § `server` (`serve_discovery`, `discovery_extra`, `public_base_url`), § `registration`, § `terms` (the `published` keys)
- `docs/server.md` § Configuration (`server_name` delegation)
- `packages/protocol/src/discovery.ts` (P2b-13) — the DTO and its Zod schema; the response must pass it
- `apps/api/src/server-key/*` (P3-22), `apps/api/src/roles/*` (P3-24), `apps/api/src/request-context/*` (P3-25)

## Requirements

1. `DiscoveryController` on the `generic` role, exempt from the maintenance switch
   (`MAINTENANCE_EXEMPT`), mounted only when `server.serve_discovery` is true.
2. Body: `serverName`, `apiBase` = `public_base_url`, `versions: ['v1']`, `capabilities` computed
   from the config (`sso.google` / `sso.apple` when enabled with a non-empty `client_ids`, `chat`
   when the `messages` module is mounted, `history.from_join` always in this slice),
   `registration`, `terms`, `serverKey` = `encodeServerKey(current.publicKey)`, then
   `discovery_extra` keys that do not collide with the fixed ones (a collision is a startup error
   from the builder, not silently dropped).
3. The built document is validated against the P2b-13 schema at startup, not per request; it is
   cached in memory and rebuilt only on restart. `Cache-Control: public, max-age=300`.
4. Public GET with no credentials; `Access-Control-Allow-Origin: *` on this one route (see Open questions).
5. `GET /` on the API host redirects to `web_client_url` when set, else 404 (never serves HTML — INVARIANT #18).

## Acceptance criteria

- [ ] The response parses with the `@moneta/protocol` schema and contains no key outside the documented set plus allowed `discovery_extra`
- [ ] With `serve_discovery: false` the path is 404
- [ ] `registration.captcha` has `siteKey` only when the provider is not `none`; the captcha secret is never present (test greps the serialised body for a planted secret)
- [ ] `discovery_extra: { serverKey: 'x' }` fails startup
- [ ] Served while `disabled: true`
- [ ] `scripts/ai/gate.sh tasks/P3-29-discovery-endpoint.md` passes

## Out of scope

- Delegation hosting on `server_name` itself (operator's web server), `old_signing_keys` publication (see P3-22 question)

## Open questions

- CORS for discovery is not specified. Default A: `Access-Control-Allow-Origin: *` on the discovery
  route only (it is a public document and a web client on another origin must read it). Option B:
  only origins in `cors.allowed_origins`, which would break "use another server" in the web client.

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a. Depends on P2b-13 for the DTO.
