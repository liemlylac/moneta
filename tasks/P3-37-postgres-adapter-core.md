---
id: P3-37
title: Postgres adapter core: pool, error mapping, migrate-on-start, ServerMeta, Lookups, Outbox
phase: 3
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-36]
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
  - pnpm -F @moneta/api exec vitest run --config vitest.pg.config.ts test/storage/postgres/core.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
  - pnpm lint
max_diff_lines: 650
roadmap: []
claimed_by:
branch:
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

1. `postgres/index.ts` registers itself with `createStorage` for `driver: postgres`; connection pool
   from config; the factory receives the role name (P3-31 `createStorage(config, { role })`) and
   uses `role_credentials[role]` when set, else the main user.
2. Migrate on start: the factory runs the P3-36 migrator before it returns when
   `migrations.run_on_start` is true and the instance runs `generic` or `all` (a worker role that
   does not run migrations only checks that the schema version is the expected one and fails with a
   clear error otherwise). `createStorage` is awaited by the boot before listen, so no request is
   served against an old schema.
3. Each port method is one statement or one short transaction touching one partition;
   `Lookups.insertIfAbsent` and outbox `claim` use conditional SQL (`ON CONFLICT` / `SKIP LOCKED`),
   never read-then-write in the app.
4. Driver errors are mapped to `StorageError` kinds in `errors.ts` (unique violation →
   `already_exists`, serialization failure → retried a bounded number of times then `conflict`,
   connection errors → `unavailable`).
5. Statement text and parameters never reach logs (INVARIANT #3): the pool's error hook logs only
   the port name and error kind.
6. The core test file runs the `ServerMeta`, `Lookups` and `Outbox` conformance suites of P3-31
   against a real Postgres (fresh schema per run) — the same suite functions the memory adapter uses.

## Acceptance criteria

- [ ] The three suites of P3-31 pass unchanged against Postgres, including the concurrent username
      claim and outbox claim exclusivity
- [ ] Starting the factory against an empty database creates the schema (`run_on_start: true`);
      with `false` and an empty database it fails with a clear message; a worker role never migrates
- [ ] A forced unique violation maps to `already_exists`; a killed connection maps to `unavailable`
- [ ] No SQL or parameter text appears in captured log output on a failing call
- [ ] `grep -rn "from 'pg'\|drizzle-orm" apps/api/src` matches only under `storage/postgres/`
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
