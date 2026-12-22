---
id: P3-32
title: Boot storage and server_name lock: create Storage at boot, refuse a different server_name
phase: 3
status: todo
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
  - ROADMAP.md
allow_protected: []
verify:
  - pnpm -F @moneta/api exec vitest run test/server-name-lock.test.ts test/boot-storage.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api test
  - pnpm -F @moneta/api typecheck
  - pnpm lint
max_diff_lines: 400
roadmap:
  - 3a Scaffold (NestJS/Fastify), `moneta.yaml` config + Zod validation of every key in `docs/configuration.md`
claimed_by:
branch:
attempts: 0
---

## Goal

The boot sequence creates the `Storage` (so every later ticket can inject it) and
`server_name` is permanent: the first start stores it through the `ServerMeta` port, and any
later start with a different value refuses to run before it listens. This is also the last
ticket of the 3a group: it ticks the ROADMAP box 3a, so it depends on every other 3a ticket.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #15, #25 ("`server_name` never changes once stored")
- `docs/server.md` § Configuration (`server_name` is configurable but immutable once used)
- `docs/configuration.md` § `server` (`server_name`, `public_base_url`)
- `apps/api/src/storage/*` (P3-31: `createStorage`, `StorageModule`, `ServerMeta`),
  `apps/api/src/boot.ts` (`startupChecks`, module list, P3-30)

## Requirements

1. In `boot.ts`, after the config is loaded and before listen: `createStorage(config.storage,
{ role })` (role omitted in `all` mode; P3-31 defines the signature), add
   `StorageModule.forRoot(storage)` to the module list, extend `BootContext` with `storage`, and
   close the storage in `close()` and when a later boot step fails. The `postgres` driver runs its
   own migrations inside its factory (P3-37), so by the time this step returns the schema exists.
2. `serverNameLockCheck(ctx)`: `putServerNameIfAbsent(config.server.server_name)`;
   if the stored value differs, throw `ServerNameMismatchError` whose message names both values
   and tells the operator to keep the stored name and change `public_base_url` instead.
3. Registered as a `startupChecks` entry; runs on every role instance (all instances share the
   database, so the first to start wins and the rest compare).
4. A storage outage is an error (retry is the orchestrator's job), never "assume it matches".
5. Tick the ROADMAP box 3a in `ROADMAP.md` (last ticket of the group; see the `roadmap` field).

## Acceptance criteria

- [ ] Boot with `storage.driver: memory` exposes the `Storage` through `@Inject(STORAGE)` in the
      running app and closes it in `close()`
- [ ] First start stores the name; second start with the same name passes
- [ ] A different name fails before the listen step (boot test with a probe on the port)
- [ ] Two instances starting concurrently with different names: exactly one boots
- [ ] `StorageError('unavailable')` propagates, no fallback
- [ ] `scripts/ai/gate.sh tasks/P3-32-server-name-lock.md` passes

## Out of scope

- Postgres persistence (the same code runs against it once P3-37 lands), admin override command,
  the migration runner (P3-36) and its start-up call (P3-37)

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a. Sits in the 3a list but needs the 3b `ServerMeta` port, so it is ordered after P3-31.

### 2026-12-22 — Claude — Planner (review round 1)

Now the owner of storage creation in boot (the review found no ticket did) and of registering the lock in `startupChecks`; retitled, size M. Depends on the other 3a tickets so it can tick the ROADMAP box 3a once.
