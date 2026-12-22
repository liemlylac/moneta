---
id: P3-24
title: Role-based bootstrap: one Nest module group per role, run in all mode
phase: 3
status: review
size: M
risk: medium
tier: B
human_review: required
depends_on: [P3-16, P3-20]
allowed_paths:
  - apps/api/src/roles/*
  - apps/api/src/modules/*
  - apps/api/src/health/*
  - apps/api/src/app.module.ts
  - apps/api/src/app.ts
  - apps/api/test/roles.test.ts
  - apps/api/test/role-ownership.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/roles.test.ts test/role-ownership.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match test
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 800
roadmap: []
claimed_by: codex
branch: task/P3-24-role-bootstrap
attempts: 0
---

## Goal

The process starts only the module groups for the roles in `instance.roles` (D21), every route is
owned by exactly one role and its path prefix (INVARIANT #23), and the `all` mode is the only
mode run and tested in the slice.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #18, #22, #23
- `docs/server.md` § Worker roles (table of roles and prefixes, "Declaring which instance does what"), § N instances per role
- `docs/configuration.md` § Per-instance file, § `server` (`serve_discovery`, `disabled`)
- `docs/architecture.md` D21
- `apps/api/src/app.ts`, `app.module.ts`, `health/` (P3-16), `apps/api/src/config/config.module.ts` (P3-20)
- `tasks/P2b-10-protocol-sync-dtos.md` requirement 2 — `@moneta/protocol` will export its own
  `Role` and `ROLE_PREFIXES` from the same table; this ticket's copies are provisional (see
  Decisions)
- Research first: compare how NestJS monorepos select modules per deployment role (dynamic
  modules built from a role list, versus separate entry points) and how Synapse's `worker_app`
  split declares route ownership; record the choice in the Log.

## Requirements

1. `src/roles/roles.ts`: `Role` union and `ROLE_PREFIXES` table from `docs/server.md` (`generic`,
   `sync`, `messages`, `realtime`, `media`, `keys`, `background`, `federation_reader`,
   `federation_sender`): the prefix strings under `/_moneta/client/v1/` (and
   `/_moneta/federation/v1/` for the two federation roles).
2. `src/roles/unversioned.ts`: the routes that live outside the versioned prefix, all owned by the
   `generic` role, as exported constants: `HEALTH_PATH` (re-exported from `health/`),
   `DISCOVERY_PATH = '/.well-known/moneta/server'` and `ROOT_PATH = '/'`, collected in
   `UNVERSIONED_ROUTES`. The ownership check accepts a `generic` controller whose route is exactly
   one of these, and nothing else outside a role's prefixes. P3-25 builds `MAINTENANCE_EXEMPT`
   from these constants; P3-29 mounts the discovery route. Nobody registers into a shared mutable
   list.
3. `@RoleRoute(role)` decorator (or equivalent metadata) applied to every controller; the
   health controller of P3-16 moves into the `generic` module (this ticket may edit `health/`).
4. One `RoleModule` per role under `src/modules/<role>/` (for example
   `src/modules/generic/generic.module.ts`), each importing nothing yet but designed so later
   tickets add their module to that file (P3-29 adds discovery to `generic`).
   `buildRoleModules(config: MonetaConfig): DynamicModule[]` returns the modules for
   `config.instance.roles`; `all` expands to every role except `federation_reader` and
   `federation_sender` (Phase 11, off while `outbound.federation.allow` is empty). The boot
   (P3-30) passes the result to `createApp({ modules })`; tests build their own config with the
   fixtures of P3-20.
5. Boot check: a controller whose route does not match its declared role's prefixes (or is not an
   unversioned `generic` route), or a route owned by two roles, fails startup with both names. A
   role with no HTTP surface (`background`, `federation_sender`) mounts no controllers. `Role` is
   the worker-role list (all nine); `HTTP_ROLES` is exported as the subset that owns a route prefix,
   and `ROLE_PREFIXES` is keyed by it.
6. A request to a prefix whose role is not enabled on this instance returns 404 with the
   documented `not_found` error body, not 500.

## Acceptance criteria

- [x] `roles: [all]` mounts every module group; `roles: [sync]` mounts only `sync` (no health,
      discovery or root unless `generic` is on)
- [x] A fixture controller with a mismatched prefix makes `createApp` throw naming controller and role
- [x] The health, discovery and root paths are accepted for `generic` and refused for any other role
- [x] A route-table test lists every registered route and asserts each belongs to exactly one role
- [x] `federation_*` roles are rejected unless `outbound.federation.allow` is non-empty
- [x] Every function, class and schema this ticket exports has a unit test, failure paths included
- [x] `scripts/ai/gate.sh tasks/P3-24-role-bootstrap.md` passes

## Out of scope

- Real endpoints (each role's tickets add them), Redis instance registry and heartbeats (3f′)
- Running split roles in production; this ticket only proves the selection logic
- Importing `Role` / `ROLE_PREFIXES` from `@moneta/protocol` (P3-42, after P2b-10)

## Open questions

_None. Answered under Decisions._

## Decisions

- **Ownership enforcement (orchestrator, 2026-12-22): option B.** Every controller in a role-based
  application, including controllers from additional imports, must declare a role and satisfy the
  ownership check; an undeclared one fails startup. Production startup must use role-based bootstrap
  (P3-30 wires it). `createApp` without a role selection may mount undecorated fixture controllers,
  so existing tests stay unchanged; a controller that does declare a role is checked there too.
- **`generic` prefixes (orchestrator, 2026-12-22): option A.** The explicit list `auth`, `sso`,
  `devices`, `pushers`, `users`, `contacts`, `spaces`, `admin` under `/_moneta/client/v1/`. A new
  generic prefix is added to the table explicitly. `admin` is provisional: `docs/server.md` names the
  admin API without a literal prefix. "Anything unclaimed" stays a proxy routing default: such a
  request gets the 404 of requirement 6.
- Provisional `Role` / `ROLE_PREFIXES` copy: P2b-10 defines the same table in `@moneta/protocol`,
  but this ticket must not wait for Phase 2b. P3-42 replaces the copy and adds a drift test.
- Health, discovery and `GET /` sit outside `/_moneta/client/v1/` on purpose (load balancers and
  `server_name` delegation need stable, unversioned URLs); this ticket makes that an explicit,
  tested exemption of the `generic` role rather than leaving it unmodelled.

- Specification of these unversioned routes (INVARIANT #24): P2b-15b adds them to `docs/server.md`
  and `spec/`. Until Phase 2b ends they are provisional; this ticket does not wait for it.

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a. `human_review: required` because the ownership check is the
mechanical form of INVARIANT #23.

### 2026-12-22 — Claude — Planner (review round 1)

Added `health/` to the allowed paths, the unversioned-route exemption (health, discovery, root),
`buildRoleModules(config)` as the composition entry point, and the provisional-copy note for P3-42.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 7: the unversioned routes are documented by P2b-15b, provisional until then. Finding 10:
worker roles and HTTP-owning roles are separate exports.

### 2026-12-22 — Executor

Blocked before implementation on the ownership rules under Open questions. Confirmed the
fixture conflict in `app.test.ts`, `errors.test.ts` and the gate's existing-test check. No gate
attempts were used and no acceptance boxes were checked.

Read `AGENTS.md` (including INVARIANTS #18, #22 and #23), `docs/ai-workflow.md`,
`tasks/README.md`, `docs/server.md` (Worker roles, instance declaration and N instances per
role), `docs/configuration.md` (server and per-instance settings), `docs/architecture.md` (D21),
and P2b-10 requirement 2. Inspected `app.ts`, `app.module.ts`, `health/`, and
`config/config.module.ts`.

- **from memory, not checked:** NestJS (MIT) supports dynamic modules that compose a single
  entry point from runtime configuration. Separate Nest application entry points make role
  selection visible in the deployment command and require separate bootstrap targets.
- **from memory, not checked:** Synapse's worker configuration selects a worker application
  with `worker_app`; listener resources and reverse-proxy routing participate in deciding which
  requests reach that worker. Synapse licensing varies by revision and was not verified.

The ticket and D21 specify config-driven composition in one deployment image. That local
requirement determines the choice of dynamic modules. The unverified comparisons do not
resolve either ownership question, and no external code was copied.

### 2026-12-22 — Planner (autonomous decision)

Small questions, decided by the orchestrator alone: see Decisions. The options are in the commit
before this one. Back to in-progress, attempts 0.

### 2026-12-22 — Executor

Read AGENTS.md (#18, #22, #23), the workflow and ticket README, server worker roles and
instance scaling, configuration's server and per-instance sections, architecture D21, and
P2b-10 requirement 2. Inspected the app, health controller, config module, and installed Nest
router source. Startup checks effective handler paths before registration, including module prefixes.
Repeated roles are deduplicated. In mixed lists, `all` expands to local roles and explicit
federation entries still require the allow-list.

- NestJS (MIT) supports dynamic modules with one bootstrap. Separate entry points move role selection
  into deployment commands and require more bootstrap targets — from memory, not checked.
- Synapse uses `worker_app`, listener resources and proxy routing to split work — from memory, not
  checked. No Synapse code was reused and its licensing was not verified.

D21 and the ticket select config-driven dynamic modules independently of the comparison.

The first gate run found diff-size and lint failures. Fixed both across the next two runs.
On attempt 3, scope, typecheck, lint, format, and all 14 targeted tests passed. Both full test
commands failed on the same existing `errors.test.ts` case with `listen EPERM` on
`127.0.0.1`. The approval request for a loopback-capable rerun failed. Status is blocked
after three attempts. The remaining check requires an environment that permits loopback TCP.

### 2026-12-22 — Orchestrator

Read the diff and ran the gate against develop outside the Codex sandbox, where the loopback test can
bind `127.0.0.1`: PASS, 548 lines. The three failed attempts were the sandbox's network denial, not the
code, so attempts go back to 0. Acceptance boxes ticked; status review.

### 2026-12-22 — Claude Opus 5.6 — Planner (review of 8f22a96: CHANGES REQUESTED)

Fix findings 1–6. Small decisions:

- The ownership rules run on every Fastify route through an `onRoute` hook installed before Nest builds
  the app; a route registered on Fastify needs the same declaration as a controller route. Nest
  middleware cannot be seen there: middleware that answers under a role prefix is not allowed, stated
  in one line where a developer would look.
- `POST /_moneta/client/v1/realtime/ticket` belongs to `generic` (sync-protocol § Realtime,
  server.md § Worker roles); the rest of `/realtime` belongs to `realtime`.
- `all` keeps leaving out the federation roles; Phase 11 revisits it.

### 2026-12-22 — Claude Sonnet 5.6 — Executor (review round 1 fixes)

- Finding 1: `guardRouteOwnership` adds an `onRoute` hook before Nest builds the app. A raw route
  declares `config.role`; a controller route is matched by method and URL. Without a role
  selection, undeclared raw routes are still allowed, as for controllers (decision B).
- Reading: only `OPTIONS *` (the `@fastify/cors` preflight catch-all) needs no role.
- A violation in a synchronous Fastify plugin is an uncaught exception, not a rejected
  `createApp`: avvio does not catch it. The process still does not start.
- A plugin that is still queued when `createApp` returns is checked when it loads (at `listen`).
- Finding 2: `EXACT_ROUTES` gives `/realtime/ticket` to `generic`; P3-42 has to keep it.
- Finding 3: the route-table test no longer expects an exact set and mounts nothing at discovery or
  root, so P3-29 can add them. Findings 5 and 6 done. Finding 4: the limit is 800 lines now.
- Finding 7 was not in the round's list; P3-30 must pass `buildRoleModules()` to `createApp` directly.
- No metrics route exists yet; a later listener has to declare a role if it uses this Fastify app.
- Each new test fails when its fix is reverted (hook, ticket route, HEAD, preflight, `close`).
