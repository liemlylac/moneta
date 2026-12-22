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
max_diff_lines: 500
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

- `AGENTS.md` — INVARIANTS #22, #23
- `docs/server.md` § Worker roles (table of roles and prefixes, "Declaring which instance does what"), § N instances per role
- `docs/configuration.md` § Per-instance file
- `docs/architecture.md` D21
- `apps/api/src/app.ts`, `app.module.ts`, `health/` (P3-16)
- Research first: compare how NestJS monorepos select modules per deployment role (dynamic
  modules built from a role list, versus separate entry points) and how Synapse's `worker_app`
  split declares route ownership; record the choice in the Log.

## Requirements

1. `Role` union and `ROLE_PREFIXES` table from `docs/server.md` (`generic`, `sync`, `messages`,
   `realtime`, `media`, `keys`, `background`, `federation_reader`, `federation_sender`), the
   prefix strings under `/_moneta/client/v1/` (and `/_moneta/federation/v1/` for the two
   federation roles).
2. `@RoleRoute(role)` decorator (or equivalent metadata) applied to every controller; the
   health controller of P3-16 becomes `generic`.
3. One empty `RoleModule` per role under `src/modules/<role>/`, registered by
   `buildAppModule(roles)`; `all` expands to every role except `federation_reader` and
   `federation_sender` (Phase 11, off while `outbound.federation.allow` is empty).
4. Boot check: a controller whose route prefix does not match its declared role, or a route owned
   by two roles, fails startup with both names. A role with no HTTP surface (`background`) mounts
   no controllers.
5. A request to a prefix whose role is not enabled on this instance returns 404, not 500.

## Acceptance criteria

- [ ] `roles: [all]` mounts every module group; `roles: [sync]` mounts only `sync` (no health unless `generic` is on)
- [ ] A fixture controller with a mismatched prefix makes `createApp` throw naming controller and role
- [ ] A route-table test lists every registered route and asserts each belongs to exactly one role
- [ ] `federation_*` roles are rejected unless `outbound.federation.allow` is non-empty
- [ ] `scripts/ai/gate.sh tasks/P3-24-role-bootstrap.md` passes

## Out of scope

- Real endpoints (each role's tickets add them), Redis instance registry and heartbeats (3f′)
- Running split roles in production; this ticket only proves the selection logic

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a. `human_review: required` because the ownership check is the
mechanical form of INVARIANT #23.
