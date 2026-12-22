---
id: P3-24
title: Role-based bootstrap: one Nest module group per role, run in all mode
phase: 3
status: todo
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
  - pnpm -F @moneta/api exec vitest run test/roles.test.ts test/role-ownership.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api test
  - pnpm -F @moneta/api typecheck
  - pnpm lint
max_diff_lines: 550
roadmap: []
claimed_by:
branch:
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
   role with no HTTP surface (`background`) mounts no controllers.
6. A request to a prefix whose role is not enabled on this instance returns 404 with the
   documented `not_found` error body, not 500.

## Acceptance criteria

- [ ] `roles: [all]` mounts every module group; `roles: [sync]` mounts only `sync` (no health,
      discovery or root unless `generic` is on)
- [ ] A fixture controller with a mismatched prefix makes `createApp` throw naming controller and role
- [ ] The health, discovery and root paths are accepted for `generic` and refused for any other role
- [ ] A route-table test lists every registered route and asserts each belongs to exactly one role
- [ ] `federation_*` roles are rejected unless `outbound.federation.allow` is non-empty
- [ ] `scripts/ai/gate.sh tasks/P3-24-role-bootstrap.md` passes

## Out of scope

- Real endpoints (each role's tickets add them), Redis instance registry and heartbeats (3f′)
- Running split roles in production; this ticket only proves the selection logic
- Importing `Role` / `ROLE_PREFIXES` from `@moneta/protocol` (P3-42, after P2b-10)

## Open questions

_None._

## Decisions

- Provisional `Role` / `ROLE_PREFIXES` copy: P2b-10 defines the same table in `@moneta/protocol`,
  but this ticket must not wait for Phase 2b. P3-42 replaces the copy and adds a drift test.
- Health, discovery and `GET /` sit outside `/_moneta/client/v1/` on purpose (load balancers and
  `server_name` delegation need stable, unversioned URLs); this ticket makes that an explicit,
  tested exemption of the `generic` role rather than leaving it unmodelled.

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a. `human_review: required` because the ownership check is the
mechanical form of INVARIANT #23.

### 2026-12-22 — Claude — Planner (review round 1)

Added `health/` to the allowed paths, the unversioned-route exemption (health, discovery, root),
`buildRoleModules(config)` as the composition entry point, and the provisional-copy note for P3-42.
