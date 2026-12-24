---
id: P3-37
title: Postgres adapter core: pool, error mapping, migrate-on-start, ServerMeta, Lookups, Outbox
phase: 3
status: in-progress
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
max_diff_lines: 650
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P3-37-postgres-adapter-core
attempts: 0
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
