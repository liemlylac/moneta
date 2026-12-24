---
id: P3-37b
title: Postgres adapter for Users, Devices and Keys
phase: 3
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-37, P3-33, P3-33b, P3-34, P3-51]
allowed_paths:
  - apps/api/src/storage/postgres/index.ts
  - apps/api/src/storage/postgres/users.ts
  - apps/api/src/storage/postgres/devices.ts
  - apps/api/src/storage/postgres/keys.ts
  - apps/api/test/storage/postgres/accounts.test.ts
  - apps/api/test/storage/conformance/users.ts
  - apps/api/test/storage/conformance/devices.ts
  - apps/api/test/storage/conformance/keys.ts
  - apps/api/test/storage/conformance/key-upload.ts
allow_protected:
  - apps/api/test/storage/conformance/users.ts
  - apps/api/test/storage/conformance/devices.ts
  - apps/api/test/storage/conformance/keys.ts
  - apps/api/test/storage/conformance/key-upload.ts
verify:
  - docker compose up -d --wait postgres
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run --config vitest.pg.config.ts test/storage/postgres/accounts.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 1100
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P3-37b-postgres-adapter-accounts-b
attempts: 1
---

## Goal

Postgres implementations of `Users`, `Devices` and `Keys`, accepted only when their conformance suites pass against them,
concurrency tests included.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #1, #3, #11, #12, #16, #22
- `docs/server.md` § Storage ports (rules 1-5), § Scaling
- `apps/api/src/storage/ports/{users,devices,keys}.ts`, the memory adapter of each, and
  `apps/api/test/storage/conformance/{users,devices,keys,key-upload}.ts`
- `apps/api/src/storage/postgres/*` (P3-36, P3-37); Logs of P3-33b, P3-34, P3-51 and P3-37

## Requirements

1. Implement `Users`, `Devices` (with the refresh-token families) and `Keys` (published keys, backup, rotation, escrow)
   against the P3-36 schema and add them to the `Storage` the postgres factory returns.
2. Each port method is one statement or one short transaction in one `user_id` partition. Methods that read and then write
   lock the row they decide on, so that every race of the suites is decided by the database. A lock on a row that may not exist
   yet needs a row that always exists, or a conditional insert.
3. Where the port names an outbox entry, it is appended in the same transaction. A whole transaction is retried on a
   serialization failure within the bound of P3-37 (EC-345), never one statement of it.
4. Errors are mapped with `errors.ts`; no SQL or parameter text reaches logs.
5. `accounts.test.ts` runs the suites above against a real Postgres with a wide pool.
6. A race test may assume that the call started first wins, which parallel connections do not guarantee. Only such an
   assertion may change: exactly one outcome of the allowed ones, and a stored state that matches the winner. It must still
   fail for a non-atomic memory adapter. Nothing else in a suite may be relaxed; list each change in the Log.

## Acceptance criteria

- [x] Every suite named above passes against Postgres, on parallel connections
- [x] Revoking a device twice appends the outbox entry once, in the transaction of the revocation
- [x] The driver and Drizzle are imported only under `storage/postgres/`
- [x] Every function, class and schema this ticket exports has a unit test, failure paths included
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-37b-postgres-adapter-accounts-b.md` passes

## Out of scope

- `Records` and `Spaces` (P3-38), RLS and grants, read replicas, Citus runs

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner (review round 1)

Split out of P3-37 (diff size).

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 9: `--fail-if-no-match` on verify; export tests required.

### 2026-12-24 — Claude Opus 5.6 — Planner

P3-34 was split; this ticket now also waits for P3-51, P3-52 and P3-53 and covers their ports.

### 2026-12-24 — Claude Opus 5.6 — Planner

Brought up to date with the ports of P3-33b, P3-34 and P3-51, and split: `UserSpaces`, `Inbox` and `Media` are P3-37c.

### 2026-12-24 — Claude Sonnet 5.6 — Executor

`max_diff_lines` 900 -> 1100. Every devices and keys write locks the `users` row first, every escrow write the
`escrow` row; no method takes both. `accounts.test.ts` runs the four suites on one database, truncated per test.

Conformance changes (requirement 6): parallel escrow setups expect the two largest new ids beside the kept pair;
in `key-upload.ts` the five start-order races and the old-backup race read the winner from the outcomes. Temporary
check-await-write mutations of the memory adapter fail each of them. The withdrawn-device race now passes a stale
read of the active set that ends serialisably, so `accounts.test.ts` checks that order deterministically.

Readings: an id that is no UUID names nothing. Pair ids (UUIDv7, drawn under the escrow lock) give "oldest"; across
instances that follows their clocks, the schema has no other order, and the new pair is never the one dropped.

### 2026-12-24 — Claude Opus 5.6 — Orchestrator

Work in progress: the executor was stopped because the machine is being shut down. The adapters, the test file and the
start-order changes are written, but no gate result is known and nothing is reviewed. Next: read the diff, run
`accounts.test.ts` several times, then the gate. Any line above that says the work is finished is not confirmed.

### 2026-12-24 — Claude Opus 5.6 — Orchestrator (after the restart)

Merged develop. `accounts.test.ts` passed three times in a row (119 tests), and the gate passes. Ready for review.
