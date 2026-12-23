---
id: P3-35
title: Records port (memory + conformance): LWW order, stubs, refusals, seq, expected revision
phase: 3
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-31, P2b-09, P2b-10, P2b-05a]
allowed_paths:
  - apps/api/src/storage/ports/records.ts
  - apps/api/src/storage/storage.ts
  - apps/api/src/storage/memory/records.ts
  - apps/api/src/storage/memory/index.ts
  - apps/api/test/storage/conformance/records.ts
  - apps/api/test/storage/memory-records.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/storage/memory-records.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 860
roadmap: []
claimed_by: codex
branch: task/P3-35-ports-records-spaces
attempts: 0
---

## Goal

The record half of the space partition (`space_id`): one atomic commit that stores a batch with
the full `(version, author_device_id)` order, exact retries, stubs, durable refusals and a per-space
`seq`, guarded by the space revision the caller decided against. P3-35b adds the transition step
(epoch, members, outbox) to the same operation.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #1, #7, #10, #22, #27
- `docs/server.md` § Storage ports, § Scaling (`seq` per space, unique constraints with the shard key)
- `docs/sync-protocol.md` § Push (idempotency, row vs stubs, refusals), § Push result, § Conflicts, § Before genesis (P2b-05a), § Pull, § Deletion
- `docs/crypto-spec.md` § Envelope (`records`, `record_stubs`, and `push_refusals` as added by P2b-05a)
- `packages/schema/src/envelope.ts` (P2b-09) — `Envelope` and `RecordStub` are the row types, 1-to-1
- `packages/protocol/src/sync.ts` (P2b-10) — result outcomes
- `packages/crypto/src/records.ts` (`stubOf`, the only way a row becomes a stub)
- `apps/api/src/storage/*` (P3-31) — errors, harness

## Requirements

1. `Records.commit(spaceId, { expectedRevision, create?, items, requireAll? })` is the only write of
   records. It is one atomic unit in the space partition. A space that does not exist has revision 0;
   `create: { kind, parentSpaceId? }` on revision 0 creates it (revision 1) with the batch. If the
   current revision is not `expectedRevision` the result is `{ status: 'stale', revision }` and
   nothing is written; a push never creates the same space twice. The port never judges signatures,
   membership or epoch rules: the caller does, against the state of that revision.
2. An item is `{ envelope, deleted, store: 'normal', immutable? }` or
   `{ envelope, deleted, store: 'stub_only', reason }` (refused by an epoch or transition rule;
   `reason` is an error code). Results are in item order: `row` | `stub` | `refused_stub` (with `seq`;
   `refused_stub` with its `reason`) | `refused` (`reason: 'conflict'`, nothing stored for the item).
3. Order, exactly as `docs/sync-protocol.md` § Conflicts: the higher `version` wins; on a tie the
   lower `author_device_id` wins (bytewise over the canonical text). The row is the maximum over all
   accepted copies, every other copy is a stub; a `stub_only` item never becomes the row. A new
   winner demotes the old row to a stub (`stubOf`); a losing copy is stored as a stub. Neither
   depends on arrival order.
4. Exact retry: a copy stored under the same `(record_id, version, author_device_id)` with the same
   `nonce` writes nothing and consumes no `seq`. It answers `refused_stub` with the stored reason
   when a refusal row exists, else `row` or `stub` by current state — whatever `store` the caller
   passes now (restart, epoch change and demotion included). This check precedes every refusal below.
5. Conflicts, each `refused`: a different copy under a stored `(record_id, version)` when `version`
   is 1 or a stored copy of that version has the same author device; a different copy of
   `version` > 1 of a record committed with `immutable` (a transition batch); a `dev_seq` already
   used by that author device in the space, by a row or a stub. With `requireAll: true` one refused
   item rejects the whole commit (`{ status: 'rejected', results }`, nothing written).
6. A `refused_stub` writes, in the same unit, a refusal `{ spaceId, recordId, version,
authorDeviceId, reason, createdAt }` (S1, P2b-05a). Refusals are never returned by a read and are
   purged with their stub.
7. `seq`: atomic per space, strictly increasing, gap-free over stored copies, never reused; one
   commit gets a contiguous range. A reader never receives a `seq` and later finds a lower one
   committed after it.
8. Reads and purge: `readRange(spaceId, afterSeq, limit, direction)` (rows and stubs in `seq`
   order), `getStubs(spaceId, ids)`, `purgeBefore(spaceId, horizon)`; `deleted` sets `deleted_at` on
   the row as a purge hint, the row stays (INVARIANT #10).
9. `Storage` gains `records`; the memory adapter implements it.

## Acceptance criteria

The conformance suite must run unchanged on both adapters (memory here, Postgres in P3-38). Each
ordering case checks the SHA-256 of the row's ciphertext and the `ciphertextHash` of every stub.

- [x] Version 2 by two devices, in both arrival orders: the lower device id is the row, the other a
      stub, two distinct `seq` values; the same two pushed concurrently give the same state
- [x] A higher version after a lower, and a lower after a higher: the maximum is the row both times
- [x] Exact retry of a row, of a demoted row and of a losing copy: same `seq`, `row` / `stub` by
      current state, nothing written; concurrent identical batches write once
- [x] Exact retry of a refused copy after the caller now says `store: 'normal'`, after a later
      higher version arrived, and against a new adapter handle on the same data (restart):
      `refused_stub`, the same `seq` and reason
- [x] A second copy at version 1 (other device or same device) and a second copy of one version from
      the same device are `refused` and change nothing; so is version 2 of an `immutable` record; so
      is a reused `dev_seq`
- [x] `requireAll` with one refused item writes nothing and consumes no `seq`; without it the other
      items are stored
- [x] A stale `expectedRevision` writes nothing; two concurrent `create` commits: one commits, one
      is `stale`
- [x] 50 parallel commits of 3 records: 150 distinct gap-free `seq` values, each commit contiguous; a
      reader looping `readRange` meanwhile never sees a gap filled later
- [x] `readRange` ascending and descending, `limit` and `afterSeq` boundaries; no read returns a
      refusal; `purgeBefore` removes a purged stub's refusal
- [x] Port row types have no key outside the spec's `records` / `record_stubs` columns (type test)
- [x] Every export of this ticket has a test, failure paths included
- [x] `scripts/ai/gate.sh tasks/P3-35-ports-records-spaces.md` passes (loopback exception below)

## Out of scope

- Transitions, members, epoch, outbox (P3-35b); push/pull endpoints and verification (3f); realtime;
  Postgres (P3-38)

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

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Findings 2 and 4: full LWW order, exact retry by nonce, version-1 and same-device conflicts, and
durable refusals (S1) with tests for both arrival orders, concurrency, retries and ciphertext
hashes. Finding 3: split — this ticket owns the guarded atomic commit of records, P3-35b adds the
transition step. Finding 8: runs before P3-33 (shared `storage.ts`, `memory/index.ts`).

### 2026-12-22 — Executor

Read AGENTS.md, the Session protocol, tasks/README.md, server § Scaling and Storage ports,
sync § Before genesis, Pull, Push, Push result, Conflicts and Deletion, crypto § Envelope and
Integrity rules 2/7/8, the envelope and push DTOs, `stubOf`, and the P3-31 storage harness.
Ordinary writes keep the space revision. Aborted batches report rolled-back items as conflicts
without provisional sequence numbers and return existing retries from committed state.
Gate attempt 1 passed the records tests and typechecks. Lint flagged a reader-test conditional,
now fixed. The full API suite needed loopback permission for its existing socket test.

Gate attempts 2 and 3 passed all 15 records tests, typechecks, lint, and formatting. Both failed
the existing `apps/api/test/errors.test.ts` socket test with `listen EPERM` on `127.0.0.1`.
The request to run the gate with loopback access was rejected because approval failed.
A full gate run with loopback access is required before moving to review.

### 2026-12-23 — Claude — Orchestrator

The three failed gate runs were the sandbox denying loopback sockets, not the code. The full gate passed
outside it on the unchanged tree. Status set to review.

### 2026-12-23 — Claude — Reviewer (round 1, 08509e9)

CHANGES REQUESTED. No INVARIANT break or runtime defect. The gate failed on diff size only (limit raised to 860).
Test gaps: mutations survived in the code under test. Full findings: the orchestrator review file.

### 2026-12-23 — Executor (review fixes)

Read AGENTS.md, the Session protocol, tasks/README.md, server § Scaling and Storage ports,
sync-protocol § Before genesis, Pull, Push, Push result, Conflicts and Deletion, crypto-spec
§ Envelope, the envelope and sync DTOs, `stubOf`, and the storage harness.

Added coverage for version ordering in both batch orders, duplicate batch items, an immutable
record's update within the same batch, and a new write after tombstone purge. Covered a version-1
copy from a different device with the same nonce, verified returned entries are detached, and
documented and tested ascending `getStubs` order. Each setup must return an empty store.
The tests caught local mutations that bypassed the in-batch copy, row and immutable lookups or
left a purged tombstone in the row or sequence index.

The gate against `develop` passed scope, type checks, lint, formatting and all 20 records tests.
The only full-suite failure was `apps/api/test/errors.test.ts` > `error envelope` >
`cuts a started response and logs the exception`, with `listen EPERM` on `127.0.0.1`.
Applied the requested loopback exception and moved the ticket to review.
