---
id: P3-36
title: Postgres schema (Drizzle) and migrations following the D20 shard rules; CI Postgres service
phase: 3
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-33, P3-34, P3-35, P2b-09]
allowed_paths:
  - apps/api/package.json
  - apps/api/drizzle.config.ts
  - apps/api/drizzle/*
  - apps/api/src/storage/postgres/schema/*
  - apps/api/src/storage/postgres/migrate.ts
  - apps/api/test/storage/postgres/schema.test.ts
  - apps/api/test/storage/postgres/migrate.test.ts
  - apps/api/test/storage/postgres/test-config.ts
  - .github/workflows/ci.yml
  - pnpm-lock.yaml
allow_protected:
  - .github/workflows/ci.yml
verify:
  - docker compose up -d --wait postgres
  - pnpm -F @moneta/api exec vitest run test/storage/postgres/schema.test.ts test/storage/postgres/migrate.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
  - pnpm lint
max_diff_lines: 800
roadmap:
  - 3b `postgres` adapter with schema + migrations
claimed_by:
branch:
attempts: 0
---

## Goal

The Postgres schema for every table the ports of P3-31..P3-35 need, shard-ready from the first
migration (one schema runs on plain Postgres and on Citus), plus a migration runner and a CI job
with a real Postgres.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #1 (no plaintext financial/message column), #10, #22, #25
- `docs/server.md` § Scaling (the two shard keys, "every primary key and unique constraint includes the shard key", FK rules, `seq` allocation), § Storage ports rule 4 (RLS, FKs, triggers only as defence in depth)
- `docs/crypto-spec.md` § Envelope (`records`, `record_stubs` — copy the columns exactly)
- `docs/configuration.md` § `storage` (`postgres.*`, `citus`, `migrations.*`)
- `apps/api/src/storage/ports/*` (P3-31..P3-35) — every port field must have a column
- `docker-compose.yml`, `.github/workflows/ci.yml`
- Research first: compare Drizzle's migration workflow, node-pg-migrate and Synapse's schema-delta
  approach for forward-only migrations, and how Citus docs recommend `create_distributed_table`
  and reference tables inside migrations; record the choice in the Log.

## Requirements

1. Drizzle schema files grouped by shard key: `space_id` (`spaces`, `space_members`, `records`,
   `record_stubs`, `space_outbox`), `user_id` (`users`, `devices`, `device_certs`,
   `refresh_tokens`/families, `user_spaces`, key directory, to-device inbox, escrow, media,
   `user_outbox`), lookups keyed by their own value (`usernames`, `email_hashes`), reference
   table `server_meta`. `server_name` is stored through `server_meta`.
2. Random `user_id` as text `u_<base32>` (no sequential ids), UUIDs for the rest; no `serial`
   keys; money-like or message-like columns are absent (INVARIANT #1).
3. Every primary key and unique constraint contains the shard key; foreign keys only inside one
   shard key or to the reference table; no FK from `records` to `users`.
4. `migrate.ts`: forward-only runner, `run_on_start` honoured, advisory lock so two instances do
   not migrate at once; when `postgres.citus` is true the migration also calls the distribution
   functions (written, but only exercised against plain Postgres in this ticket).
5. A schema lint test walks the Drizzle table config and fails on: a PK or unique without the
   shard key, an FK across shard keys, a column named like the banned list of INVARIANT #1, a
   `real`/`double precision`/`float` column (INVARIANT #6), a table not assigned to a shard key.
6. `test-config.ts` builds the test `storage` config from the compose credentials (no env vars
   in server code; the test file may read them); CI gets a `services: postgres` entry and runs
   the same tests. Tests fail loudly when Postgres is unreachable — no skipping.

## Acceptance criteria

- [ ] Migrating an empty database creates every table; migrating twice is a no-op; two concurrent runners end with one applied set
- [ ] Schema lint test passes, and a deliberately bad fixture table makes each rule fail (tests on the lint function itself)
- [ ] `records` and `record_stubs` columns equal the spec's column lists (test compares names and nullability)
- [ ] CI workflow starts Postgres and the schema tests run in it
- [ ] `scripts/ai/gate.sh tasks/P3-36-postgres-schema-migrations.md` passes

## Out of scope

- Adapter code (P3-37, P3-38), RLS policies and per-role grants (3i), a Citus run, read replicas

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3b. Depends on every port ticket so each port field has a column, and
on P2b-09 for the envelope fields. `max_diff_lines` excludes the generated `drizzle/meta`.
