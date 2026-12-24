---
id: P3-42
title: Replace provisional Role/ROLE_PREFIXES, discovery path and protocol ceilings with @moneta/protocol
phase: 3
status: done
size: S
risk: medium
tier: B
human_review: optional
depends_on: [P2b-10, P2b-13, P2b-14, P3-19, P3-24, P3-39]
allowed_paths:
  - apps/api/src/roles/roles.ts
  - apps/api/src/roles/unversioned.ts
  - apps/api/src/config/ceilings.ts
  - apps/api/test/protocol-drift.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/protocol-drift.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match test
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 200
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P3-42-protocol-constants-in-api
attempts: 1
---

## Goal

`apps/api` has one source for the HTTP role prefixes, the discovery path and the protocol
ceilings: `@moneta/protocol`. P3-19 and P3-24 had to copy them because the protocol package did not
exist yet; this removes the copies so the tables cannot drift. Worker roles (including those with
no HTTP routes) stay defined in `apps/api`.

## Context

Read before starting:

- `AGENTS.md` — INVARIANT #23
- `packages/protocol/src/endpoint.ts` (`Role`, `ROLE_PREFIXES`), `discovery.ts` (`DISCOVERY_PATH`),
  `sync.ts` (`MAX_PULL_LIMIT`, `MAX_PUSH_RECORDS`) (P2b-10, P2b-13)
- `apps/api/src/roles/*` (P3-24), `apps/api/src/config/ceilings.ts` (P3-19)

## Requirements

1. `roles.ts` keeps the worker-role union `Role` of P3-24 (the protocol's `Role` covers only roles
   that own HTTP routes) and takes the client-API entries of `ROLE_PREFIXES` from
   `@moneta/protocol`; `federation_reader` keeps its local `/_moneta/federation/v1/` prefix.
   `unversioned.ts` takes `DISCOVERY_PATH` from the protocol; `ceilings.ts` re-exports the protocol
   ceilings under the names P3-19 uses.
2. `test/protocol-drift.test.ts` compares the client-API HTTP roles only (`generic`, `sync`,
   `messages`, `realtime`, `media`, `keys`, as in `docs/server.md` § Worker roles): protocol
   `ROLE_PREFIXES` keys equal that set; every protocol `Role` is a worker `Role`; `background` and
   `federation_sender` have no prefix; every `ENDPOINTS` entry (complete once P2b-14 is done) is
   accepted by P3-24's route-ownership check for its role; `DISCOVERY_PATH`, `MAX_PULL_LIMIT` and
   `MAX_PUSH_RECORDS` are pinned.
3. If the protocol table differs from what P3-24 encoded, the ticket records the difference in the
   Log and adapts the call sites inside the allowed paths, or blocks with a question.

## Acceptance criteria

- [x] No literal copy of the client-API prefix table, `/.well-known/moneta/server` or `500` ceilings remains in `apps/api/src`
- [x] The drift test passes and fails when a client-API role is removed from either table (shown by a temporary edit noted in the Log)
- [x] Every function, class and schema this ticket exports has a unit test, failure paths included
- [x] `scripts/ai/gate.sh tasks/P3-42-protocol-constants-in-api.md` passes

## Out of scope

- Any new endpoint or role behaviour

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner (review round 1)

Created: P3-24 and P3-19 copy values that Phase 2b defines in `@moneta/protocol`; the review asked for a drift test or follow-up.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 10: compares only client-API HTTP roles with the protocol's table; worker roles without
routes stay local. Depends on P2b-14 so the endpoint registry is complete.

### 2026-12-23 — Claude Sonnet 5.6 — Executor

`roles.ts` derives the client-API prefixes and `EXACT_ROUTES` from `@moneta/protocol`;
`unversioned.ts` and `ceilings.ts` take their values from it. No new exports. The gate passed on its
first run. One later run failed only on the formatting of this Log (`attempts` 1).

The two tables do differ (requirement 3). `API_PREFIX`, path and ceiling values are equal.

- `/admin`: in the P3-24 table, not in the protocol's. `server.md` § Worker roles gives the admin API
  to `generic`, and P3-24's decision lists `admin` as provisional. The spec supports keeping it, so it
  stays a local addition in `roles.ts`, pinned by the drift test.
- `/realtime/ticket`: the protocol lists it as a `generic` prefix, so it would also claim
  `/realtime/ticket/x`. `server.md` says the exact route belongs to `generic`, which supports the API's
  exact match. It is derived as "a protocol prefix nested inside another protocol prefix".
- Unclaimed paths: the protocol's `defineEndpoint` gives them to `generic`; the API gives them no
  owner (P3-24 decision: "anything unclaimed" is a proxy routing default). Unchanged.

Readings made (changeable later):

- `federation_reader` stays `/_moneta/federation/v1` without the trailing slash of requirement 1:
  matching adds the slash, and an existing test pins this form.
- "`500` ceilings" means the ceilings. The config defaults `count(500)` in `config/sections/limits.ts`
  are not ceilings and are outside `allowed_paths`.

Temporary edits, each restored; `protocol-drift.test.ts` failed for every one:

- Protocol: `media` role removed (suite fails to load), `/contacts` removed, `/extra` added,
  discovery path changed, `MAX_PULL_LIMIT` changed, `MAX_PUSH_RECORDS` changed.
- API: `media` removed, `/admin` removed, `/extra` added, exact ticket route lost, discovery path
  changed, `MAX_PULL_LIMIT` changed.

### 2026-12-23 — Claude Sonnet 5.6 — Reviewer: APPROVE (7e6c24a)

Gate passes. No ownership difference over 653 paths, all 69 endpoints included; 15 mutations on both sides each failed
the drift test. A second nested protocol prefix would be read as one exact route; the pinned test fails first.
