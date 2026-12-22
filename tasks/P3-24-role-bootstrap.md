---
id: P3-24
title: Role-based bootstrap: one Nest module group per role, run in all mode
phase: 3
status: blocked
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
max_diff_lines: 550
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

- [ ] `roles: [all]` mounts every module group; `roles: [sync]` mounts only `sync` (no health,
      discovery or root unless `generic` is on)
- [ ] A fixture controller with a mismatched prefix makes `createApp` throw naming controller and role
- [ ] The health, discovery and root paths are accepted for `generic` and refused for any other role
- [ ] A route-table test lists every registered route and asserts each belongs to exactly one role
- [ ] `federation_*` roles are rejected unless `outbound.federation.allow` is non-empty
- [ ] Every function, class and schema this ticket exports has a unit test, failure paths included
- [ ] `scripts/ai/gate.sh tasks/P3-24-role-bootstrap.md` passes

## Out of scope

- Real endpoints (each role's tickets add them), Redis instance registry and heartbeats (3f′)
- Running split roles in production; this ticket only proves the selection logic
- Importing `Role` / `ROLE_PREFIXES` from `@moneta/protocol` (P3-42, after P2b-10)

## Open questions

### Should `createApp` enforce ownership on existing fixture controllers?

Requirements 3 and 5 require controller ownership at startup. The existing tests in
`apps/api/test/app.test.ts` and `apps/api/test/errors.test.ts` pass an undecorated `/probe`
controller to `createApp` and expect it to serve requests. The session protocol and gate protect
existing tests, and neither file is in this ticket's allowed paths.

- **(A) Enforce ownership on every application.** Rule: “Every controller mounted by
  `createApp` must declare a role, and every resolved route must match that role's prefix or
  one of the three exact generic exemptions. Authorize migration of the two existing fixture
  tests to annotated controllers under a versioned prefix through an explicit gate scope
  exception.”
- **(B) Enforce ownership in role-based bootstrap.** Rule: “Every controller in a role-based
  application, including controllers from additional imports, must declare a role and satisfy
  the ownership check. Production startup must use role-based bootstrap. Direct module
  composition without a role selection may mount undecorated fixture controllers for existing
  integration tests.”

### Which versioned paths does `generic` own?

The worker table in `docs/server.md` names the admin API without a literal prefix and assigns
“anything unclaimed” to `generic`. Requirements 1 and 2 ask for a prefix table and say the check
accepts nothing outside a role's prefixes except the three exact generic exemptions.

- **(A) Use an explicit list.** Rule: “The generic versioned prefixes are `auth`, `sso`,
  `devices`, `pushers`, `users`, `contacts`, `spaces` and `admin`, under
  `/_moneta/client/v1/`. Add any future generic prefix explicitly to the ownership table.”
- **(B) Use a versioned fallback.** Rule: “Within `/_moneta/client/v1/`, a route belongs to
  `generic` if no other role's prefix owns it. The other roles' prefixes remain reserved even
  when their modules are disabled. Outside that namespace, generic owns only the three exact
  unversioned exemptions.”

## Decisions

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
