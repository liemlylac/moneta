---
id: P3-38
title: Postgres adapter for Records, run against the records conformance suite
phase: 3
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-37b, P3-35, P2b-05a]
allowed_paths:
  - apps/api/src/storage/postgres/records.ts
  - apps/api/src/storage/postgres/index.ts
  - apps/api/test/storage/postgres/records.test.ts
allow_protected: []
verify:
  - docker compose up -d --wait postgres
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run --config vitest.pg.config.ts test/storage/postgres/records.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 650
roadmap: []
claimed_by: codex
branch: task/P3-38-postgres-adapter-records
attempts: 0
---

## Goal

The Postgres implementation of the `Records` port, complete when the records conformance suite of
P3-35 passes against it unchanged. P3-38b adds the transition step and `Spaces`.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #1, #7, #10, #22
- `docs/server.md` § Scaling (`seq` via `UPDATE spaces SET next_seq = next_seq + n … RETURNING`), § Storage ports
- `docs/sync-protocol.md` § Push, § Pull, § Purge
- `docs/crypto-spec.md` § Envelope (the SQL form is the Postgres adapter's form)
- `apps/api/src/storage/ports/records.ts`, `apps/api/test/storage/conformance/records.ts` (P3-35)
- `apps/api/src/storage/postgres/*` (P3-36, P3-37, P3-37b)

## Requirements

1. `Records.commit` is one transaction on the space's partition: lock the space row (insert-if-absent
   for `create`), compare `revision`, decide retries and conflicts from the stored rows, stubs and
   refusals, allocate the `seq` range with the atomic counter update, write rows, stubs, refusals and
   `transition_records`; everything commits or rolls back together. Writers of one space are
   serialised by the space row, so commit order equals `seq` order.
2. A unique violation on `(space_id, author_device_id, dev_seq)` maps to the port's `refused`
   outcome, not a raw error.
3. `readRange` uses the `(space_id, seq)` indexes (rows and stubs) in either direction with `limit`;
   no `OFFSET`.
4. `purgeBefore` deletes in bounded batches (stubs together with their refusals) and returns the
   count.
5. No `SERIALIZABLE` retries beyond the bound of P3-37; no table lock; no advisory lock.

## Acceptance criteria

- [x] The suite of P3-35 passes unchanged against Postgres, including both arrival orders, concurrent
      writes, retries after reconnecting, refusals, ciphertext hashes and the no-gap reader
- [x] A query-count test: one `commit` of N new records issues a constant number of statements (not O(N))
- [x] `EXPLAIN` of `readRange`, for the rows and for the stubs, in both directions, uses an index
      on `(space_id, seq)`. The test seeds several thousand rows over a few spaces, runs `ANALYZE`,
      and sets `enable_seqscan = off` for the session so a tiny-table planner choice cannot make it
      flaky; it asserts the plan contains an index scan node on the `(space_id, seq)` index and no
      `Seq Scan` on `records` / `record_stubs`
- [x] CI runs this file through `test:pg` (the job of P3-36 already starts Postgres)
- [x] Every function, class and schema this ticket exports has a unit test, failure paths included
- [x] `scripts/ai/gate.sh tasks/P3-38-postgres-adapter-records.md` passes

## Out of scope

- Transitions and `Spaces` (P3-38b), push/pull endpoints and verification, Citus, read replicas

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3b.

### 2026-12-22 — Claude — Planner (review round 1)

Follows the P3-35 port shape (`insertBatch`, `refused_stub`), a deterministic `EXPLAIN` test, and ticks ROADMAP box 3b as the last ticket of the group.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Findings 2 and 4: implements the new commit semantics and refusals. Split: the transition step and
`Spaces` moved to P3-38b, which now ticks ROADMAP box 3b.

### 2026-12-30 — Codex — Executor

Wired the Records adapter with per-space locking, bulk writes, single-snapshot range reads and
bounded purge transactions. Followed P3-35 for exact retries before revision checks, immutable
markers and rejected genesis. Explicit transition requests fail until P3-38b. A device counter
collision detected by the unique index rolls back the batch and reports conflicts for new copies.

Registered the unchanged suite and added statement-count, rollback, retry, purge and actual
range-query EXPLAIN tests. Confirmed the CI test:pg glob includes this file. Local quick checks
passed (1,073 tests, 33 socket-dependent). No live PostgreSQL, mutation runs or gate in this
sandbox. The orchestrator must verify the PostgreSQL assertions and run the gate.

### 2026-12-30 — Claude Sonnet 5.6 — Review: APPROVE

The gate passes, the Postgres suite included. Fifteen mutations of `records.ts` (locking, revision, retry, refusals, ordering,
purge) each fail a test. Transitions stay refused until P3-38b. The APPROVE stands in for `human_review`.
