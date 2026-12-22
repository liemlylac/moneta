---
id: P3-38
title: Postgres adapter for Records and Spaces, run against the conformance suites
phase: 3
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-37b]
allowed_paths:
  - apps/api/src/storage/postgres/records.ts
  - apps/api/src/storage/postgres/spaces.ts
  - apps/api/src/storage/postgres/index.ts
  - apps/api/test/storage/postgres/records.test.ts
  - ROADMAP.md
allow_protected: []
verify:
  - docker compose up -d --wait postgres
  - pnpm -F @moneta/api exec vitest run --config vitest.pg.config.ts test/storage/postgres/records.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
  - pnpm lint
max_diff_lines: 650
roadmap:
  - 3b Storage ports + `in-memory` adapter + conformance suite (D23)
claimed_by:
branch:
attempts: 0
---

## Goal

Postgres implementations of the `Records` and `Spaces` ports; the adapter is complete when the
records/spaces conformance suites pass against it, in CI, on plain Postgres.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #1, #7, #10, #22
- `docs/server.md` § Scaling (`seq` via `UPDATE spaces SET next_seq = next_seq + n … RETURNING`), § Storage ports
- `docs/sync-protocol.md` § Push, § Pull, § Purge
- `docs/crypto-spec.md` § Envelope (the SQL form is the Postgres adapter's form)
- `apps/api/src/storage/ports/records.ts`, `spaces.ts`, `apps/api/test/storage/conformance/records.ts`, `spaces.ts` (P3-35)
- `apps/api/src/storage/postgres/*` (P3-36, P3-37, P3-37b)

## Requirements

1. `Records.insertBatch` in one transaction on the space's partition: allocate the `seq` range
   with the atomic counter update, insert the row (`ON CONFLICT (space_id, record_id)` decides
   replace vs stub by `version`), insert stubs for every other copy and for `stub_only` items
   (`refused_stub`), write the member-notification outbox entries; the whole batch commits or
   rolls back together; a unique violation on `(space_id, author_device_id, dev_seq)` maps to the port's
   documented outcome, not a raw error.
2. `readRange` uses the `(space_id, seq)` indexes (rows and stubs) in either direction with `limit`; no `OFFSET`.
3. `purgeBefore` deletes in bounded batches and returns the count; `markDeleted` only sets
   `deleted_at`.
4. `Spaces.compareAndSetMembers` / `advanceEpoch` use `UPDATE … WHERE version = $expected` (or
   `epoch = $from`) and return `conflict` on zero rows.
5. No `SERIALIZABLE` retries beyond the bound used in P3-37; no table lock; no advisory lock on
   a hot path.

## Acceptance criteria

- [ ] All suites of P3-35 pass unchanged against Postgres, including 50 parallel batches, same-`record_id` insert races, `refused_stub`, batch atomicity, the concurrent-reader no-gap test and epoch advance races
- [ ] A query-count test: one `insert` of a batch of N records issues a constant number of statements (not O(N))
- [ ] `EXPLAIN` of `readRange`, for the rows and for the stubs, in both directions, uses an index
      on `(space_id, seq)`. The test seeds several thousand rows over a few spaces, runs `ANALYZE`,
      and sets `enable_seqscan = off` for the session so a tiny-table planner choice cannot make it
      flaky; it asserts the plan contains an index scan node on the `(space_id, seq)` index and no
      `Seq Scan` on `records` / `record_stubs`
- [ ] CI runs this file through `test:pg` (the job of P3-36 already starts Postgres)
- [ ] ROADMAP box 3b is ticked in this ticket's commit (last ticket of the group: P3-31 … P3-38)
- [ ] `scripts/ai/gate.sh tasks/P3-38-postgres-adapter-records.md` passes

## Out of scope

- Push/pull endpoints and verification, Citus, read replicas

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3b.

### 2026-12-22 — Claude — Planner (review round 1)

Follows the P3-35 port shape (`insertBatch`, `refused_stub`), a deterministic `EXPLAIN` test, and ticks ROADMAP box 3b as the last ticket of the group.
