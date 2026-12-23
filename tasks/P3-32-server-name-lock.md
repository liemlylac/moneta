---
id: P3-32
title: Boot storage and server_name lock: create Storage at boot, refuse a different server_name
phase: 3
status: blocked
size: M
risk: medium
tier: B
human_review: optional
depends_on: [P3-27, P3-28, P3-29, P3-30, P3-31]
allowed_paths:
  - apps/api/src/server-name-lock/*
  - apps/api/src/boot.ts
  - apps/api/test/server-name-lock.test.ts
  - apps/api/test/boot-storage.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/server-name-lock.test.ts test/boot-storage.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match test
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 400
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P3-32-server-name-lock
attempts: 1
---

## Goal

The boot sequence creates the `Storage` (so every later ticket can inject it) and
`server_name` is permanent: the first start stores it through the `ServerMeta` port, and any
later start with a different value refuses to run before it listens. The ROADMAP box 3a is
ticked by P3-45, which follows this ticket.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #15, #25 ("`server_name` never changes once stored")
- `docs/server.md` § Configuration (`server_name` is configurable but immutable once used)
- `docs/configuration.md` § `server` (`server_name`, `public_base_url`)
- `apps/api/src/storage/*` (P3-31: `createStorage`, `StorageModule`, `ServerMeta`),
  `apps/api/src/boot.ts` (`startupChecks`, module list, P3-30)

## Requirements

1. In `boot.ts`, after the config is loaded and before listen: `createStorage(config.storage,
{ roles, mayMigrate })` with `roles = config.instance.roles` and
   `mayMigrate` true when they contain `all` or `generic` (P3-31 defines the signature), add
   `StorageModule.forRoot(storage)` to the module list, extend `BootContext` with `storage`, and
   close the storage in `close()` and when a later boot step fails. The `postgres` driver runs its
   own migrations inside its factory (P3-37), so by the time this step returns the schema exists.
2. `serverNameLockCheck(ctx)`: `putServerNameIfAbsent(config.server.server_name)`;
   if the stored value differs, throw `ServerNameMismatchError` whose message names both values
   and tells the operator to keep the stored name and change `public_base_url` instead.
3. Registered as a `startupChecks` entry; runs on every role instance (all instances share the
   database, so the first to start wins and the rest compare).
4. A storage outage is an error (retry is the orchestrator's job), never "assume it matches".

## Acceptance criteria

- [x] Boot with `storage.driver: memory` exposes the `Storage` through `@Inject(STORAGE)` in the
      running app and closes it in `close()`
- [x] Boot passes `mayMigrate: true` for `[all]` and `[generic]` and `false` for `[sync]` (test with a
      registry double)
- [x] First start stores the name; second start with the same name passes
- [x] A different name fails before the listen step (boot test with a probe on the port)
- [x] Two instances starting concurrently with different names: exactly one boots
- [x] `StorageError('unavailable')` propagates, no fallback
- [x] Every function, class and schema this ticket exports has a unit test, failure paths included
- [ ] `scripts/ai/gate.sh tasks/P3-32-server-name-lock.md` passes

## Out of scope

- Postgres persistence (the same code runs against it once P3-37 lands), admin override command,
  the migration runner (P3-36) and its start-up call (P3-37)

## Open questions

Boot now calls `createStorage`, as requirement 1 says. `apps/api/test/boot.test.ts` and
`discovery.test.ts` boot with the `minimal.yaml` fixture, whose driver is the default `postgres`,
and no `postgres` adapter is registered before P3-37. So 7 existing tests fail with
`storage adapter not registered`. After P3-37 they would instead try to reach the host `postgres`.
Neither file is in `allowed_paths`. How should they pass?

- **(A)** Recommended. Rule text: "`allowed_paths` and `allow_protected` also list
  `apps/api/test/boot.test.ts` and `apps/api/test/discovery.test.ts`; the only change in each is the
  line `storage: { driver: 'memory' },` in the config overlay of `setup()` / `bootArgs()`."
  Tried locally and not committed: all 858 `@moneta/api` tests pass.
- **(B)** Rule text: "Until P3-37 registers it, boot creates no `Storage` and runs no `server_name`
  lock when `storage.driver` has no registered adapter." This needs no test change now, but a
  `postgres` server starts without the lock (INVARIANT #25), `BootContext.storage` becomes optional,
  and P3-37 meets the same test failures.

Setting `driver: memory` in `minimal.yaml` instead was tried: it breaks
`roles.test.ts` (split mode), so it is not an option as is.

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a. Sits in the 3a list but needs the 3b `ServerMeta` port, so it is ordered after P3-31.

### 2026-12-22 — Claude — Planner (review round 1)

Now the owner of storage creation in boot (the review found no ticket did) and of registering the lock in `startupChecks`; retitled, size M. Depends on the other 3a tickets so it can tick the ROADMAP box 3a once.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 11: passes `roles` and `mayMigrate`. Finding 12: the ROADMAP box 3a moves to P3-45 (the
cap and inbox keys wait for P2b-05b).

### 2026-12-23 — Claude Sonnet 5.6 — Executor: blocked on existing tests

Implemented all requirements; the ticket's two new test files pass. Blocked only by the open
question above. One gate run, since the failure does not depend on the code.

Readings made (all changeable later):

- `ServerNameMismatchError` extends `ConfigError`, because `main.ts` prints the message only for
  that class; otherwise the operator would not see the two names. The log line stays value-free.
- The name must also pass the storage `serverName` type before it is written, so a name the config
  accepts but clients reject is never stored for good. It fails as a `ConfigError` without the value,
  on every role.
- A failing `close()` after a failed boot is logged as `storage.unavailable` (class and code only)
  and the boot error is rethrown.
- On shutdown the storage closes after the server has drained.
- The lock is written before the app is built and before listen, so a first boot that fails later
  (bad `discovery_extra`, port taken) has already stored the name.

Mutations: 19 of 20 failed a test; the survivor was a no-op rewrite of the `listen` call.
Reviewer: check the last reading, and `boot.ts` cleanup paths.
