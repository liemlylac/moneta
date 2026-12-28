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
  - apps/api/src/storage/postgres/outbox.ts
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
max_diff_lines: 1400
roadmap: []
claimed_by: codex
branch: task/P3-37b-postgres-adapter-accounts-b
attempts: 2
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

The executor was stopped before a gate run. Merged develop; `accounts.test.ts` then passed in four runs, and every gate
check passes. Ready for review.

### 2026-12-26 — Codex gpt-6.3-astra — Reviewer: CHANGES REQUESTED (2985fee)

Escrow ids from two instances can be out of creation order, so a confirmation can delete a newer pair. Five mutations of the
memory adapter survive the revised key-upload suite. A withdrawal for a user that does not exist yet takes no lock. Joins in
request paths. Edge cases: outbox serialization errors are not retried, the OPAQUE CAS uses two statements.

### 2026-12-26 — Claude Opus 5.6 — Planner (small decisions, orchestrator alone)

- **Escrow order: no schema change.** Under the `escrow` row lock the adapter draws an id that is greater than every
  `pair_id` the user has: a fresh UUIDv7, or the largest existing id plus one when the fresh one is not greater. Creation
  order and id order are then the same on any instance and with any clock, and confirm, eviction and listing keep using it.
- **No joins:** `docs/server.md` rule 1 stands. Read the two tables by `user_id` in one transaction with one snapshot, or
  under the row lock.
- All six numbered code findings are fixed here, edge cases 5 and 6 included. `outbox.ts` is added to `allowed_paths` for
  finding 5. `max_diff_lines` is 1400.

### 2026-12-26 — Executor (review fixes)

Applied the latest Planner decisions and all six code findings.

- Escrow setup reads the existing pairs under the escrow row lock and allocates a UUIDv7 greater than the largest
  held ID, advancing its counter and timestamp on rollover while preserving the UUID version and variant.
  Confirmation, eviction and listing follow that creation order. The Postgres regression simulates independent
  generators with reversed draws, verifies rollover, eviction and both older/newer confirmations.
- Device/certificate and escrow/pair reads are partition-keyed statements with a repeatable-read, read-only snapshot
  for public reads and the existing partition lock for writes. No schema change.
- Withdrawal and single-family revocation refuse an absent user before acting on its partition. The withdrawal
  regression creates a user and registers a device after the missing-user lock read. Existing deleted users still
  permit withdrawal. OPAQUE CAS classifies absence/deletion and version failure in one locked transaction.
- The outbox writer preserves retryable driver errors when called inside the device transaction. The regression
  injects both 40001 and 40P01 during the append query and checks one committed event after retry.
- Conformance changes (requirement 6): parallel escrow setups check the retained pair, cardinality, uniqueness and
  membership of the two other survivors without inferring a creation order from UUIDs. Sequential eviction and
  confirmation assertions remain. Key upload retains all winner-independent race assertions and adds deterministic
  backup replacement/stale rejection, successful one-device rotations after both withdrawal kinds, and a held-append
  barrier for both withdrawal kinds.
- All five memory mutations were repeated independently and restored. Failing tests respectively: stale backup
  succeeds (1), valid backup before first rotation refused (1), single-device rotation refused (5, including the
  direct certificate test), rotation bypasses the partition queue (2), partition serialization removed (2).

Own readings: AGENTS.md INVARIANTS #1, #3, #11, #12, #15, #16, #22; docs/server.md § Scaling and Storage ports,
rules 1–5; docs/crypto-spec.md § Device revocation and Setup, password change and restore;
docs/client-api.md § Directory and backup; docs/identity-and-auth.md § At the device cap, DPoP and Devices;
Users, Devices and Keys ports, their memory implementations and conformance suites; Postgres transaction,
error, outbox and schema implementations; P3-33b, P3-34, P3-51 and P3-37 Logs. The Planner-approved diff limit
remains 1400. No external research was needed for these fixes.

Verification: three memory suites passed 127 tests after restoring the mutations. The first two full gate runs
had lint failures in the new test code, corrected before the third run. Third gate: scope, workspace and API
typecheck, lint (both runs), formatting passed; workspace tests had 1073 API tests pass and 33 existing tests
fail solely with listen EPERM (127.0.0.1 or 0.0.0.0) in test/boot-storage.test.ts, test/boot.test.ts,
test/discovery.test.ts, test/errors.test.ts, test/outbound/client.test.ts and test/outbound/proxy.test.ts.
Docker socket access is denied; all 128 tests in test/storage/postgres/accounts.test.ts (including the four
new adapter-specific cases and five additional conformance cases) could not run because database setup fails
with connect EPERM 127.0.0.1:55432. Postgres suite compiles. Per the session's sandbox exception, status review
with two counted failed attempts; the orchestrator must rerun the full gate outside the sandbox.
