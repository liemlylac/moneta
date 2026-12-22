---
id: P3-37
title: Postgres adapter for ServerMeta, Lookups, Outbox, Users, Devices, Keys, UserSpaces, Media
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
  - apps/api/src/storage/postgres/users.ts
  - apps/api/src/storage/postgres/devices.ts
  - apps/api/src/storage/postgres/keys.ts
  - apps/api/src/storage/postgres/user-spaces.ts
  - apps/api/src/storage/postgres/media.ts
  - apps/api/src/storage/storage.ts
  - apps/api/test/storage/postgres/accounts.test.ts
  - pnpm-lock.yaml
allow_protected: []
verify:
  - docker compose up -d --wait postgres
  - pnpm -F @moneta/api exec vitest run test/storage/postgres/accounts.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
  - pnpm lint
max_diff_lines: 800
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

The `postgres` driver of `createStorage` for the user-partitioned and lookup ports, accepted
only because it passes the same conformance suites as the memory adapter, concurrency tests
included.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #3, #22; "Domain code never imports a DB driver or ORM"
- `docs/server.md` § Storage ports (rules 1-5: one partition per call, atomic only inside one partition, outbox, DB features as defence in depth only, explicit purge), § Scaling
- `docs/configuration.md` § `storage.postgres` (pool, `statement_timeout`, `role_credentials`)
- `apps/api/src/storage/ports/*`, `apps/api/src/storage/memory/*`, `apps/api/test/storage/conformance/*` (P3-31..P3-34)
- `apps/api/src/storage/postgres/schema/*` and `migrate.ts` (P3-36)
- Research first: compare how Drizzle with `node-postgres` handles conditional inserts
  (`ON CONFLICT DO NOTHING RETURNING`), `UPDATE … WHERE version = $n RETURNING` for CAS, and
  `FOR UPDATE SKIP LOCKED` for outbox claims; record it in the Log.

## Requirements

1. `postgres/index.ts` registers itself with `createStorage` for `driver: postgres`; connection pool
   from config; a role passes its `role_credentials` when set (P3-31 `createStorage` takes the
   role name).
2. Each port method is one statement or one short transaction touching one partition; refresh
   token `rotate`, escrow `recordWrongAttempt`, quota `addToQuota`, `Lookups.insertIfAbsent` and
   outbox `claim` use conditional SQL (CAS / `SKIP LOCKED`), never read-then-write in the app.
3. Driver errors are mapped to `StorageError` kinds in `errors.ts` (unique violation →
   `already_exists`, serialization failure → retried a bounded number of times then `conflict`,
   connection errors → `unavailable`).
4. Statement text and parameters never reach logs (INVARIANT #3): the pool's error hook logs only
   the port name and error kind.
5. The accounts test file runs every conformance suite of the ports above against a real Postgres
   (fresh schema per run) — the same suite functions the memory adapter uses.

## Acceptance criteria

- [ ] Every suite of P3-31, P3-33, P3-34 passes unchanged against Postgres, including: refresh-token reuse race, escrow attempt-counter race, quota race, concurrent username claim, outbox claim exclusivity
- [ ] A forced unique violation maps to `already_exists`; a killed connection maps to `unavailable`
- [ ] No SQL or parameter text appears in captured log output on a failing call
- [ ] `grep -rn "from 'pg'\|drizzle-orm" apps/api/src` matches only under `storage/postgres/`
- [ ] `scripts/ai/gate.sh tasks/P3-37-postgres-adapter-accounts.md` passes

## Out of scope

- `Records` and `Spaces` (P3-38), RLS and grants, read replicas, Citus runs

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3b.
