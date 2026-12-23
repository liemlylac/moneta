---
id: P3-29
title: Discovery endpoint /.well-known/moneta/server on the generic role
phase: 3
status: review
size: S
risk: medium
tier: B
human_review: optional
depends_on: [P2b-13, P3-22, P3-24, P3-25, P3-39]
allowed_paths:
  - apps/api/src/discovery/*
  - apps/api/src/modules/generic/*
  - apps/api/test/discovery.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/discovery.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 400
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P3-29-discovery-endpoint
attempts: 1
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
- `packages/protocol/src/discovery.ts` (P2b-13) — the DTO and its Zod schema, `DISCOVERY_PATH`
  and `KNOWN_CAPABILITIES`; the response must pass it
- `apps/api/src/server-key/*` (P3-22), `apps/api/src/roles/*`, `apps/api/src/modules/generic/*`
  (P3-24), `apps/api/src/request-context/*` (P3-25), `apps/api/src/config/config.module.ts` (P3-20)

## Requirements

1. `DiscoveryController` on the `generic` role at the unversioned `DISCOVERY_PATH`, mounted only
   when `server.serve_discovery` is true. A `DiscoveryModule` is added to the `generic` module of
   P3-24 (this ticket may edit `src/modules/generic/*`); it reads the config through `CONFIG` and
   the key through `SERVER_KEY`. The maintenance exemption already covers the path:
   P3-25 builds `MAINTENANCE_EXEMPT` from the same constant, so nothing is registered here. A test
   asserts `DISCOVERY_PATH` equals the protocol's constant (a mismatch means P3-24's provisional
   value drifted).
2. Body: `serverName`, `apiBase` = `public_base_url`, `versions: ['v1']`, `capabilities` computed
   from the config using the capability names of `KNOWN_CAPABILITIES` (P2b-13), never string
   literals (`sso.google` / `sso.apple` when enabled with a non-empty `client_ids`, `chat` when
   `instance.roles` mounts `messages`, `history.from_join` always in this slice),
   `registration`, `terms`, `serverKey` = `encodeServerKey(current.publicKey)`, then
   `discovery_extra` keys that do not collide with the fixed ones (a collision is a startup error
   from the builder, not silently dropped).
3. The built document is validated against the P2b-13 schema at startup, not per request; it is
   cached in memory and rebuilt only on restart. `Cache-Control: public, max-age=300`.
4. Public GET with no credentials; `Access-Control-Allow-Origin: *` on this one route (see Decisions).
5. `GET /` on the API host redirects to `web_client_url` when set, else 404 (never serves HTML — INVARIANT #18).

## Acceptance criteria

- [x] The response parses with the `@moneta/protocol` schema and contains no key outside the documented set plus allowed `discovery_extra`
- [x] With `serve_discovery: false` the path is 404
- [x] `registration.captcha` has `siteKey` only when the provider is not `none`; the captcha secret is never present (test greps the serialised body for a planted secret)
- [x] `discovery_extra: { serverKey: 'x' }` fails startup
- [x] Served while `disabled: true`
- [x] With `roles: [sync]` (no `generic`) the path is 404; with `all` it is mounted by the `generic` module
- [x] Every function, class and schema this ticket exports has a unit test, failure paths included
- [x] `scripts/ai/gate.sh tasks/P3-29-discovery-endpoint.md` passes

## Out of scope

- Delegation hosting on `server_name` itself (operator's web server), `old_signing_keys` publication (see P3-22 question)

## Open questions

_None._

## Decisions

- CORS for discovery is not specified. Planner default (recorded in `tasks/QUESTIONS.md`, plan-3):
  `Access-Control-Allow-Origin: *` on the discovery route only (it is a public document and a web
  client on another origin must read it). Option B: only origins in `cors.allowed_origins`, which
  would break "use another server" in the web client.
- Revisit if: the human wants discovery limited to configured origins.

- These routes are not in the generated client catalogue. P2b-15b documents discovery, health and
  the root redirect (302) in `docs/server.md` and `spec/`; until Phase 2b ends they are provisional.

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a. Depends on P2b-13 for the DTO.

### 2026-12-22 — Claude — Planner (review round 1)

Mounts through `modules/generic` (allowed path), uses the P3-24 path constants and the P2b-13 capability names, and the `@moneta/protocol` dependency comes from P3-39. The ROADMAP box 3a is ticked by P3-32.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 7: discovery, health and the root redirect are documented by P2b-15b; provisional until
Phase 2b ends.

### 2026-12-23 — Claude Sonnet 5.6 — Executor

Added `apps/api/src/discovery/` (builder, `DiscoveryController`, `RootController`) and
`test/discovery.test.ts`. Gate passed on the second run; 32 hand mutations each failed a test.

Readings made here (changeable later):

- No `DiscoveryModule`: `test/roles.test.ts` requires that `all` loads exactly the role modules, so
  both classes are listed in `GenericModule`.
- `DiscoveryController` is a provider that registers its route on Fastify (`config.role: generic`),
  not a Nest `@Controller`: the route must be absent when not served, and
  `test/request-context.test.ts` declares its own route on the same path.
- It also stays unmounted when no `SERVER_KEY` or `CONFIG` is provided (test apps only; `boot`
  provides both). With `serve_discovery: false` nothing is built, so nothing is validated.
- `GET /` answers 302. Under `disabled: true` it, and an unserved discovery path, answer 503.
- Only the fields of the discovery table are published. Other keys that `configuration.md` marks
  _published_ (`admin_contact`, `usernames`, `password`, limits, ...) have no field in the DTO.

For the Planner (outside this ticket's paths):

- The config schema accepts a `server_name` that the DTO rejects: a label starting or ending with
  `-`, a label over 63 characters, or a name over 253. Such a server now fails startup with
  `discovery.serverName` while it serves discovery. Fix: tighten `canonicalHost`.
- `chat` follows this instance's `instance.roles`, as the ticket says. In a split deployment a
  `generic` worker without `messages` omits `chat` although another worker serves it.
- Reviewer: the `@moneta/sync-core` tests timed out once in the first gate run and passed on the
  second; this diff does not touch them.
