---
id: P3-37
title: Postgres adapter core: pool, error mapping, migrate-on-start, ServerMeta, Lookups, Outbox
phase: 3
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-36, P3-23, P3-43]
allowed_paths:
  - apps/api/package.json
  - apps/api/src/storage/postgres/client.ts
  - apps/api/src/storage/postgres/errors.ts
  - apps/api/src/storage/postgres/index.ts
  - apps/api/src/storage/postgres/server-meta.ts
  - apps/api/src/storage/postgres/lookups.ts
  - apps/api/src/storage/postgres/outbox.ts
  - apps/api/src/storage/storage.ts
  - apps/api/test/storage/postgres/core.test.ts
  - pnpm-lock.yaml
allow_protected: []
verify:
  - docker compose up -d --wait postgres
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run --config vitest.pg.config.ts test/storage/postgres/core.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 780
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P3-37-postgres-adapter-core
attempts: 1
---

## Goal

The `postgres` driver of `createStorage`: connection pool, error mapping, migration on start, and
the first three ports (`ServerMeta`, `Lookups`, `Outbox`), accepted only because they pass the same
conformance suites as the memory adapter, concurrency tests included. P3-37b adds the account ports.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #3, #22; "Domain code never imports a DB driver or ORM"
- `docs/server.md` § Storage ports (rules 1-5: one partition per call, atomic only inside one partition, outbox, DB features as defence in depth only, explicit purge), § Scaling
- `docs/configuration.md` § `storage.postgres` (pool, `statement_timeout`, `role_credentials`), `migrations.run_on_start` ("only an instance with role `generic` or `all` runs them")
- `apps/api/src/storage/*`, `apps/api/src/storage/memory/*`, `apps/api/test/storage/conformance/*` (P3-31)
- `apps/api/src/storage/postgres/schema/*` and `migrate.ts` (P3-36)
- Research first: compare how Drizzle with `node-postgres` handles conditional inserts
  (`ON CONFLICT DO NOTHING RETURNING`), `UPDATE … WHERE version = $n RETURNING` for CAS, and
  `FOR UPDATE SKIP LOCKED` for outbox claims; record it in the Log.

## Requirements

1. `postgres/index.ts` exports the factory and `storage.ts` adds it to the default registry for
   `driver: postgres`; connection pool from config. The factory receives `StorageOptions`
   (P3-31): it uses `role_credentials[role]` when `roles` is exactly one role other than `all` and
   an entry exists, else the main user.
2. Migrate on start: the factory runs the P3-36 migrator before it returns when
   `migrations.run_on_start` and `options.mayMigrate` are both true; otherwise it only checks that
   the schema version is the expected one and fails with a clear error. `createStorage` is awaited
   by the boot before listen, so no request is served against an old schema.
3. Each port method is one statement or one short transaction touching one partition;
   `Lookups.insertIfAbsent` and outbox `claim` use conditional SQL (`ON CONFLICT` / `SKIP LOCKED`),
   never read-then-write in the app.
4. Driver errors are mapped to `StorageError` kinds in `errors.ts` (unique violation →
   `already_exists`, serialization failure → retried a bounded number of times then `conflict`,
   connection errors → `unavailable`).
5. Statement text and parameters never reach logs (INVARIANT #3): the pool's error hook logs only the
   constant `storage.unavailable` with class and code (P3-23) and counts the kind (P3-43).
6. The core test file runs the `ServerMeta`, `Lookups` and `Outbox` conformance suites of P3-31
   against a real Postgres (fresh schema per run) — the same suite functions the memory adapter uses.

## Acceptance criteria

- [ ] The three suites of P3-31 pass unchanged against Postgres, including the concurrent username
      claim and outbox claim exclusivity
- [ ] Starting the factory against an empty database creates the schema (`run_on_start: true`);
      with `run_on_start: false` or `mayMigrate: false` and an empty database it fails with a clear
      message and creates nothing; role credentials are used only for a single non-`all` role
- [ ] A forced unique violation maps to `already_exists`; a killed connection maps to `unavailable`
- [ ] No SQL or parameter text appears in captured log output on a failing call
- [ ] `grep -rn "from 'pg'\|drizzle-orm" apps/api/src` matches only under `storage/postgres/`
- [ ] Every function, class and schema this ticket exports has a unit test, failure paths included
- [ ] `scripts/ai/gate.sh tasks/P3-37-postgres-adapter-core.md` passes

## Out of scope

- The user-partitioned ports (P3-37b), `Records` and `Spaces` (P3-38), RLS and grants, read
  replicas, Citus runs

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3b.

### 2026-12-22 — Claude — Planner (review round 1)

Split: `Users`, `Devices`, `Keys`, `UserSpaces` and `Media` moved to P3-37b (diff size). This ticket
now owns migrate-on-start (the review found no owner) and the per-role credential selection. The file
was renamed from `P3-37-postgres-adapter-accounts.md` to `P3-37-postgres-adapter-core.md`; the ticket was never started.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 11: takes `roles` and `mayMigrate`; registers in the default registry without touching the
P3-31 tests. Finding 6: constant log message, error kind as a counter.

### 2026-12-23 — Orchestrator (from the P3-32 review)

- Boot now creates the storage first. Give every connect, lock and close call a timeout, so a hanging database cannot
  hang the boot or hide the first error. `close()` is idempotent.
- Until this adapter is registered, a server with the default `postgres` driver does not start (`driver: memory` does). The
  operator sees only `boot.failed Error unknown`: print a clear message for a storage error, without connection details.

### 2026-12-24 — Claude Sonnet 5.6 — Executor

Implemented all requirements; `blocked` only on the diff limit (Open questions). Acceptance holds in the gate run:
42 Postgres tests, typecheck, lint, format, full test; `pg` and `drizzle-orm` are imported only under
`storage/postgres/`. Boxes stay open until the gate passes.

Research (Drizzle 0.45.4 on node-postgres, installed source): its builder has `onConflictDoNothing` / `DoUpdate` with
`returning`, `update().where().returning()` and `for('update', { skipLocked })`, so all three patterns are possible.
The ports use plain `pg` with bound values instead: `DrizzleQueryError` puts the statement and its parameters in the
error message (INVARIANT #3), and the data-modifying CTEs are shorter as SQL. Drizzle still owns schema and migrations.

Readings to check in review:

- Ports of P3-37b and P3-38 reject with `UnavailableError`, so the factory can return a whole `Storage` now.
- Migrations use the main user; role credentials are for the pool only.
- "Expected version": the newest applied migration equals the newest one in the journal, so an instance that may not
  migrate also refuses a newer schema.
- Unknown SQLSTATEs map to `unavailable` with only the code in the message.
- Lease, release and processed times come from the application clock, as in the memory adapter.
- `listPending` reads both outbox tables across partitions, the sweep the port allows.
- Timeouts (constants, not configuration): connect 10s, migration 5min, close 10s, query `statement_timeout` + 10s.
  The migration deadline is a race around `runMigrations`, whose own connect and lock waits have no limit.
- A UUID check keeps `ack` of an unknown id a no-op.

Follow-ups outside `allowed_paths`:

- `StorageOptions.metrics` is optional and `boot.ts` does not pass it, so `storage_errors_total` is not counted in a
  running server until boot creates the registry before the storage and passes it.
- `main.ts` still writes only `boot.failed` for a storage error; the factory logs `storage.unavailable` with class and
  code just before. The "schema is not at the expected version" message reaches the thrown error, not the terminal.
- `OutboxWriter.append` does not retry; P3-38 must retry its whole transaction on a serialization failure.

### 2026-12-24 — Claude Opus 5.6 — Planner (autonomous decision)

Small, process only → A: `max_diff_lines` 780. Splitting off the tests would merge exports without tests.

### 2026-12-24 — Claude Opus 5.6 (orchestrator) — Reviewer: APPROVE (8b4434a)

Stand-in for Codex, same vendor, allowed by the human for now. The three suites of the memory adapter pass unchanged on a real Postgres. Conditional statements and row locks decide every race, errors keep only the SQLSTATE, an abandoned database cannot hang the boot. Every reading is accepted. Follow-ups: EC-344, EC-345.
