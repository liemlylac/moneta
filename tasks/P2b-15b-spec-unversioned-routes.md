---
id: P2b-15b
title: Spec the unversioned HTTP routes (health, discovery, root redirect) in server.md and spec/
phase: 2b
status: done
size: S
risk: high
tier: A
human_review: required
depends_on: [P2b-15]
allowed_paths:
  - docs/server.md
  - spec/README.md
  - spec/unversioned-routes.v1.md
allow_protected:
  - docs/server.md
verify:
  - grep -q '^## Unversioned routes' docs/server.md
  - test -f spec/unversioned-routes.v1.md
  - grep -q 'unversioned-routes.v1.md' spec/README.md
  - pnpm format:check
max_diff_lines: 160
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P2b-15b-spec-unversioned-routes
attempts: 0
---

## Goal

Health, discovery and the root redirect are not under `/_moneta/client/v1`, so the OpenAPI catalogue
generated from `packages/protocol` (P2b-15) does not contain them. They are written into the spec, so
no endpoint exists outside `spec/` (INVARIANT #24). Until Phase 2b ends, what P3-16, P3-24 and P3-29
build for these routes is provisional.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #18, #23, #24
- `docs/server.md` § Worker roles, § Configuration
- `docs/identity-and-auth.md` § Discovery and self-hosting, § Discovery document
- `docs/configuration.md` § `server` (`serve_discovery`, `disabled`, `web_client_url`)
- `tasks/P3-16-api-scaffold-v2.md`, `tasks/P3-24-role-bootstrap.md`, `tasks/P3-29-discovery-endpoint.md`

## Requirements

1. `docs/server.md`: a section `## Unversioned routes`, all owned by the `generic` role: for each of
   `GET /_moneta/health`, `GET /.well-known/moneta/server` and `GET /` the response status, body,
   headers (cache, CORS), authentication (none) and behaviour in maintenance (`server.disabled`).
2. `spec/unversioned-routes.v1.md`, written by hand (not generated): the same contract for a third
   party implementer; the discovery body is linked, not copied. `spec/README.md` lists the file.
3. Record what the P3 tickets built; where the text differs from them, name the follow-up in the Log.

## Acceptance criteria

- [x] Both documents name the three routes and agree on status, body and headers
- [x] No route outside these three and `/_moneta/client/v1` is exposed by a ticket without an entry
- [x] `pnpm format:check` passes
- [x] `scripts/ai/gate.sh tasks/P2b-15b-spec-unversioned-routes.md` passes

## Out of scope

- Code; changing the generator of P2b-15; federation routes (Phase 11)

## Open questions

_None._

## Log

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Created for review finding 7: the unversioned routes had no `spec/` owner.

### 2026-12-24 — claude-sonnet-5-6 — Executor

Wrote `docs/server.md` § Unversioned routes, `spec/unversioned-routes.v1.md` and the README entry
from the code of P3-16, P3-24, P3-25 and P3-29, checked with a temporary injection test (not
committed). `GATE_BASE=develop` gate passed on the first run.

Readings of mine, for the reviewer:

- A web server that serves discovery on `server_name` sends the same status, body and headers.
- `HEAD`, other methods, trailing slash, no preflight and `X-Request-Id` are written as built.
- "No other route outside the prefix" rests on a search of `tasks/` and `docs/`; the pusher's
  routes belong to `apps/pusher`.

The Goal says the OpenAPI catalogue lacks these routes; it does contain discovery (body, no
headers), so the new file links its schema.

Follow-ups, where docs and code differ or something is missing:

1. `configuration.md` marks `server.disabled` and `disabled_message` reloadable; they are read once
   at boot. Needs the SIGHUP work (left out of P3-20, P3-25, P3-30).
2. `cors.allowed_origins` is parsed and never applied: no client API response has CORS headers. No
   ticket found.
3. Health exists on `generic` instances only, so instances of other roles have no probe.
4. Already listed: EC-308 (URL and `server_name` checks), EC-309 (`chat` in split deployments),
   EC-310 (_published_ settings missing from discovery).

### 2026-12-24 — Claude Opus 5.6 — Planner

P3-49 now applies `cors.allowed_origins`; the preflight and CORS sentences follow it. The follow-ups are EC-321 and EC-322.

### 2026-12-24 — Claude Opus 5.6 (orchestrator) — Reviewer: APPROVE (00e7fb1)

Stand-in for Codex, same vendor, allowed by the human for now. Status, bodies, cache and CORS headers match the code of develop, P3-49 included. Nit: in maintenance a preflight of a listed origin is still 204.
