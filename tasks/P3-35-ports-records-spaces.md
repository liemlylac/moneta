---
id: P3-35
title: Records and Spaces ports (memory + conformance): idempotent insert, seq allocation, membership CAS
phase: 3
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-31, P2b-09, P2b-10]
allowed_paths:
  - apps/api/src/storage/ports/records.ts
  - apps/api/src/storage/ports/spaces.ts
  - apps/api/src/storage/storage.ts
  - apps/api/src/storage/memory/records.ts
  - apps/api/src/storage/memory/spaces.ts
  - apps/api/src/storage/memory/index.ts
  - apps/api/test/storage/conformance/records.ts
  - apps/api/test/storage/conformance/spaces.ts
  - apps/api/test/storage/memory-records-spaces.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api exec vitest run test/storage/memory-records-spaces.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
  - pnpm lint
max_diff_lines: 700
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

The two ports at the heart of sync (partition `space_id`): `Records` with last-writer-wins
rows, stubs for every other accepted copy and a per-space `seq`, and `Spaces` with membership
compare-and-set and the current epoch — with the concurrency tests the spec demands.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #1, #7, #10, #22, #27
- `docs/server.md` § Storage ports (rules, `Records` / `Spaces` rows, conformance concurrency list), § Scaling (`seq` per space, unique constraints with the shard key)
- `docs/sync-protocol.md` § Push (idempotency, LWW row vs stubs, refused pushes kept as stubs), § Pull (ascending, newest-first for chat), § Errors, § Purge
- `docs/crypto-spec.md` § Envelope (the `records` and `record_stubs` tables), § Record format (the server stores `format` as given, 1..32767), § Keyring and epochs (the server reads `epoch` records only to know the current epoch)
- `packages/schema/src/envelope.ts` (P2b-09) — `Envelope` and `RecordStub` types are the port's row types, 1-to-1
- `packages/protocol/src/sync.ts` (P2b-10) — result codes the domain maps from port outcomes
- `apps/api/src/storage/*` (P3-31) — errors, harness, `OutboxWriter`

## Requirements

1. `Records` (all writes of one push go through one call, atomic in the space partition):
   `insertBatch(spaceId, items)` where each item is `{ envelope, storeAs: 'normal' | 'stub_only' }`
   and the domain has already decided whether a record is accepted or refused by an epoch or
   transition rule (the port never judges signatures or membership). It returns one result per item,
   in order, with the four outcomes of the push result table in `docs/sync-protocol.md`:
   `row` (stored as the row), `stub` (accepted, an LWW loser or another copy), `refused_stub`
   (`storeAs: 'stub_only'`: stored as a stub only, with its own `seq`, never the row; a retry
   gets the same `seq`) — each with its `seq` — and an idempotent repeat of the same record (same
   `record_id`, version and `nonce`) returns the original outcome and `seq`, writing nothing. A
   `refused` push stores nothing and so never reaches the port. A higher `version` replaces the row
   and demotes the old copy to a stub; other copies of one `record_id` become stubs; the unique
   `(space_id, author_device_id, dev_seq)` rule is enforced. The whole batch is one unit: either
   every item is stored, with one contiguous `seq` range, or none is (a transition batch, an
   `epoch` record plus its dependants, must never be half-stored). `readRange(spaceId, afterSeq,
limit, direction)` returns rows and stubs in `seq` order; `getStubs(spaceId, ids)`,
   `markDeleted` (sets `deleted_at` as a purge hint, the row stays), `purgeBefore(spaceId, horizon)`.
2. `seq` allocation: atomic per space, strictly increasing, gap-free for accepted records, never
   reused; a batch gets one contiguous range. A reader running while writers commit sees a prefix of
   the committed order: it never receives a `seq` and later misses a lower one that commits after
   it (writers of one space are serialised, so commit order equals `seq` order).
3. `Spaces`: `create(spaceId, genesis)` insert-if-absent (the first accepted genesis creates the
   space, no separate create call), `getMembers`, `compareAndSetMembers(spaceId, expectedVersion, next)` with an outbox entry per changed member for `UserSpaces`, `currentEpoch` (never decreases), `advanceEpoch(spaceId, from, to)` CAS.
4. The port never looks inside `ciphertext`; the only record it may decode is the `epoch` record
   the caller passes as a parsed `{ epoch }` argument.
5. `Storage` gains `records`, `spaces`; the memory adapter implements them.

## Acceptance criteria

- [ ] Two concurrent batches containing the same `record_id` + version: one `row`, the other the
      same outcome and the same `seq` with nothing new written
- [ ] Two concurrent inserts of different versions of one `record_id`: final row is the higher version, the other is a stub, both `seq` values distinct
- [ ] 50 parallel batches of 3 records: 150 distinct, gap-free `seq` values, each batch contiguous
- [ ] `storeAs: 'stub_only'` returns `refused_stub` with its own `seq`, the record is never the row
      and never changes the current epoch or the member list; a retry returns the same `seq`
- [ ] A batch with one invalid item (the unique `(author_device_id, dev_seq)` clash) stores nothing:
      no row, no stub, no `seq` consumed (transition-batch atomicity)
- [ ] A reader looping `readRange` while writers insert in parallel never sees a gap that a later
      read fills
- [ ] `readRange` ascending and descending are consistent with inserts; `limit` and `afterSeq` boundaries
- [ ] `compareAndSetMembers` with a stale version fails `conflict`; the member-change outbox entry is appended exactly once per change
- [ ] `advanceEpoch` cannot go down; concurrent advances: highest wins, no lost update
- [ ] No column outside the `records` / `record_stubs` tables of the spec exists in the port's row types (type test against the P2b-09 `Envelope` keys)
- [ ] `scripts/ai/gate.sh tasks/P3-35-ports-records-spaces.md` passes

## Out of scope

- Push/pull endpoints, signature and membership checks (3f), realtime fan-out, Postgres

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3b. Blocked until P2b-09 (envelope v2) and P2b-10 (sync DTOs) are done,
because the row types come from them.

### 2026-12-22 — Claude — Planner (coordination note)

P3-33, P3-34 and P3-35 each add one field to `apps/api/src/storage/storage.ts` and one block to
`memory/index.ts`; merge them one after the other (a trivial rebase), do not run them as
simultaneous branches off the same base.

### 2026-12-22 — Claude — Planner (review round 1)

`Records` now has the full push-result vocabulary (`refused_stub` with `stub_only`), batch atomicity and a no-gap read guarantee; the earlier `inserted | replaced_row | stubbed | duplicate` set did not match `docs/sync-protocol.md`.
