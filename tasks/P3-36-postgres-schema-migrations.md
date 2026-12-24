---
id: P3-36
title: Postgres schema (Drizzle) and migrations following the D20 shard rules; CI Postgres service
phase: 3
status: blocked
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-33, P3-33b, P3-34, P3-51, P3-52, P3-53, P3-35, P3-35b, P2b-09, P2b-05a, P3-27]
allowed_paths:
  - apps/api/package.json
  - apps/api/vitest.pg.config.ts
  - apps/api/drizzle.config.ts
  - apps/api/drizzle/*
  - apps/api/src/storage/postgres/schema/*
  - apps/api/src/storage/postgres/schema-lint.ts
  - apps/api/src/storage/postgres/migrate.ts
  - apps/api/test/storage/schema-lint.test.ts
  - apps/api/test/storage/postgres/schema.test.ts
  - apps/api/test/storage/postgres/migrate.test.ts
  - apps/api/test/storage/postgres/test-config.ts
  - .github/workflows/ci.yml
  - docker-compose.yml
  - .prettierignore
  - pnpm-lock.yaml
allow_protected:
  - .github/workflows/ci.yml
  - docker-compose.yml
verify:
  - docker compose up -d --wait postgres
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/storage/schema-lint.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match test:pg
  - pnpm format:check
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 800
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P3-36-postgres-schema-migrations
attempts: 2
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
   `record_stubs`, `push_refusals`, `transition_records`, `space_outbox`), `user_id` (`users`, `devices`, `device_certs`,
   `refresh_tokens`/families, `user_spaces`, key directory, to-device inbox, escrow (active and pending pair, each with its id, one
   attempt counter; P3-34), media,
   `user_outbox`), lookups keyed by their own value (`usernames`, `email_hashes`), reference
   table `server_meta`. `server_name` is stored through `server_meta`.
2. Random `user_id` as text `u_<base32>` (no sequential ids), UUIDs for the rest; no `serial`
   keys; money-like or message-like columns are absent (INVARIANT #1).
3. Every primary key and unique constraint contains the shard key; foreign keys only inside one
   shard key or to the reference table; no FK from `records` to `users`.
   `push_refusals` has exactly the columns of crypto-spec § Envelope as amended by P2b-05a
   (`space_id, record_id, version, author_device_id, reason, created_at`, primary key on the first
   four); `transition_records (space_id, record_id)` marks records committed with `immutable`;
   `spaces` holds `revision`, `epoch` and `next_seq`.
4. `migrate.ts`: forward-only runner, `run_on_start` honoured, advisory lock so two instances do
   not migrate at once; when `postgres.citus` is true the migration also calls the distribution
   functions (written, but only exercised against plain Postgres in this ticket).
5. `schema-lint.ts` exports a pure function (and `test/storage/schema-lint.test.ts`, which needs
   no database and so runs in the default `pnpm test`) that walks the Drizzle table config and fails on: a PK or unique without the
   shard key, an FK across shard keys, a column named like the banned list of INVARIANT #1, a
   `real`/`double precision`/`float` column (INVARIANT #6), a table not assigned to a shard key.
6. Indexes the read paths need are part of the schema: unique `(space_id, seq)` on `records` and
   on `record_stubs` (pull reads both ordered by `seq`; without the stub index a `record_stubs`
   read scans the space), `(space_id, record_id)` for the row lookup, and the unique
   `(space_id, author_device_id, dev_seq)`.
7. Postgres tests are a separate project: `vitest.pg.config.ts` includes only
   `test/storage/postgres/**`, and `package.json` gets the script `test:pg`
   (`vitest run --config vitest.pg.config.ts`). The default `test` script and `pnpm test` stay
   database-free (the default vitest config of P3-16 excludes that folder). `test-config.ts`
   builds the test `storage` config from the compose credentials (no env vars in server code; the
   test file may read them). `test:pg` fails loudly when Postgres is unreachable — no skipping.
8. CI: `.github/workflows/ci.yml` gets a separate job with `services: postgres` that runs
   `pnpm -F @moneta/api --fail-if-no-match test:pg`; the existing job and its `pnpm test` do not need a database.
9. `drizzle-kit` writes `apps/api/drizzle/meta/*.json` (and migration SQL) that prettier would
   reformat, which fails `pnpm format:check`; add `apps/api/drizzle/meta/` to `.prettierignore`
   and keep the generated SQL formatted as emitted.

10. The dev database listens on host port 55432, in `docker-compose.yml`, the CI service and `test-config.ts`: 5432 is often
    another project's database, which a test must never reach. `docker-compose.yml` gets `name: moneta`, so every worktree
    shares one container. The tests create and drop their own database, whose name starts with `moneta_test_`, and refuse
    to drop any other.

## Acceptance criteria

- [x] Migrating an empty database creates every table; migrating twice is a no-op; two concurrent runners end with one applied set
- [x] The schema lint passes on the real schema, and a deliberately bad fixture table makes each rule fail (tests on the lint function itself)
- [x] `push_refusals` columns and primary key equal the spec's
- [x] `records` and `record_stubs` columns equal the spec's column lists (test compares names and nullability)
- [x] `records` and `record_stubs` each have a unique `(space_id, seq)` index (schema test)
- [x] `pnpm test` (default project) passes with no Postgres running; `pnpm -F @moneta/api test:pg`
      runs the Postgres tests and fails with a clear message when it is unreachable
- [x] CI has a Postgres job that runs `test:pg`; `pnpm format:check` is green with generated migrations present
- [x] Every function, class and schema this ticket exports has a unit test, failure paths included
- [ ] `scripts/ai/gate.sh tasks/P3-36-postgres-schema-migrations.md` passes

## Out of scope

- Adapter code (P3-37, P3-37b, P3-38), RLS policies and per-role grants (3i), a Citus run, read replicas

## Open questions

**Diff limit (2026-12-24).** The work is complete and every gate check passes except the size: 1144 lines against
`max_diff_lines: 800` (about 1200 with this ticket's own entry, which the gate counts). Of these, 227 are the generated `drizzle/0000_init.sql` (only `drizzle/meta` is excluded),
about 510 hand-written code and config, and 350 tests. Cutting 340 lines would mean dropping tests. Options:

- (A, recommended) Raise `max_diff_lines` to 1300. One cohesive unit, nothing to redo.
- (B) Split: P3-36a = schema, lint, its test, generated SQL, dependencies (about 750 lines); P3-36b = `migrate.ts`,
  the `test:pg` project and tests, compose, CI (about 400 lines). The column tests move to 36b, which has the runner.

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3b. Depends on every port ticket so each port field has a column, and
on P2b-09 for the envelope fields. `max_diff_lines` excludes the generated `drizzle/meta`.

### 2026-12-22 — Claude — Planner (review round 1)

Postgres tests moved to a `test:pg` project and CI job so the default gate needs no database; the schema lint is a pure function tested in the default project; added the `record_stubs (space_id, seq)` index and the `.prettierignore` entry for generated migration metadata.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 4: `push_refusals` table. Finding 3: `revision` and `transition_records`. Finding 8: after
P3-27 (`apps/api/package.json`, lockfile).

### 2026-12-24 — Claude Opus 5.6 — Planner

P3-34 was split; this ticket now also waits for P3-51, P3-52 and P3-53 and covers their ports.

### 2026-12-24 — Claude Opus 5.6 — Planner

Requirement 10 added, small decision: on the development machine 5432 already serves another project. Redis keeps its
port until a ticket needs it.

### 2026-12-24 — Claude Sonnet 5.6 — Executor

Implemented all requirements; `blocked` only on the diff limit (Open questions). Last gate run: every check green,
size 1144 > 800. The `migrate` concurrency test fails when the advisory lock is removed.

Versions: `drizzle-orm` 0.45.4 (Apache-2.0), `pg` 8.23.1 (MIT), `drizzle-kit` 0.31.11 (MIT, dev), `@types/pg`
8.23.1 (MIT, dev). New transitive packages are MIT, ISC (`pg-int8`) or Apache-2.0 (`@drizzle-team/brocli`);
`drizzle-kit` pulls two deprecated `@esbuild-kit/*` packages (dev only). `postgres` (postgres.js) was not chosen:
its licence is Unlicense.

Migration workflow compared: Drizzle (SQL generated from the schema, forward-only runner, no lock of its own, so
`migrate.ts` adds a session advisory lock); `node-pg-migrate` (hand-written up/down, a second description of the
schema); Synapse (numbered delta files, forward-only, applied deltas recorded; no generator). Chosen: Drizzle.
The last two were compared from prior knowledge, not re-read. Citus: `create_reference_table` and
`create_distributed_table(..., colocate_with => ...)` (docs.citusdata.com v13 reference DDL) run after the
migrations for every table not in `pg_dist_partition`; not run against Citus.

Readings to check in review:

- No foreign keys: the memory adapter accepts inbox, media, `user_spaces` and escrow rows for a user with no
  `users` row, and Citus then needs no distribution order.
- `sslmode` `allow` and `prefer` are refused by the runner: node-postgres has no fallback to plain text.
- Tables beyond requirement 1: `object_ids` (lookup of P3-53), `user_keys` (key directory), `escrow`,
  `escrow_pairs`, `escrow_charges`, `inbox_offers`. No push-target or contact table: no port has them.
- Columns for port behaviour: `space_members.position` (member order), `devices.registered_at` (list order);
  UUID family, outbox, pair and message ids (v7 gives the order), so the adapters create them.

Hazard for later schema tickets: Drizzle applies only migrations newer (journal `when`) than the last applied one,
so one generated on an older branch and merged later is skipped silently. Regenerate it after merging `develop`.
