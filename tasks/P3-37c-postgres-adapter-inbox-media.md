---
id: P3-37c
title: Postgres adapter for UserSpaces, Inbox and Media
phase: 3
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-37b, P3-52, P3-53]
allowed_paths:
  - apps/api/src/storage/postgres/index.ts
  - apps/api/src/storage/postgres/user-spaces.ts
  - apps/api/src/storage/postgres/inbox.ts
  - apps/api/src/storage/postgres/media.ts
  - apps/api/test/storage/postgres/inbox-media.test.ts
  - apps/api/test/storage/conformance/user-spaces.ts
  - apps/api/test/storage/conformance/inbox.ts
  - apps/api/test/storage/conformance/media.ts
allow_protected:
  - apps/api/test/storage/conformance/user-spaces.ts
  - apps/api/test/storage/conformance/inbox.ts
  - apps/api/test/storage/conformance/media.ts
verify:
  - docker compose up -d --wait postgres
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run --config vitest.pg.config.ts test/storage/postgres/inbox-media.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 700
roadmap: []
claimed_by: codex
branch: task/P3-37c-postgres-adapter-inbox-media
attempts: 0
---

## Goal

Postgres implementations of `UserSpaces`, `Inbox` and `Media`, accepted only when their conformance suites pass against them,
concurrency tests included.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #1, #3, #22
- `docs/server.md` § Storage ports (rules 1-5), § Scaling
- `apps/api/src/storage/ports/{user-spaces,inbox,media}.ts`, the memory adapter of each, and
  `apps/api/test/storage/conformance/{user-spaces,inbox,media}.ts`
- `apps/api/src/storage/postgres/*` (P3-36, P3-37); Logs of P3-52, P3-53 and P3-37b

## Requirements

1. Implement `UserSpaces`, `Inbox` and `Media`
   against the P3-36 schema and add them to the `Storage` the postgres factory returns.
2. Each port method is one statement or one short transaction in one `user_id` partition. Methods that read and then write
   lock the row they decide on, so that every race of the suites is decided by the database. A lock on a row that may not exist
   yet needs a row that always exists, or a conditional insert.
3. Removed media rows older than the longest configured period may go (EC-341). A whole transaction is retried on a
   serialization failure within the bound of P3-37 (EC-345), never one statement of it.
4. Errors are mapped with `errors.ts`; no SQL or parameter text reaches logs.
5. `inbox-media.test.ts` runs the suites above against a real Postgres with a wide pool.
6. A race test may assume that the call started first wins, which parallel connections do not guarantee. Only such an
   assertion may change: exactly one outcome of the allowed ones, and a stored state that matches the winner. It must still
   fail for a non-atomic memory adapter. Nothing else in a suite may be relaxed; list each change in the Log.

## Acceptance criteria

- [ ] Every suite named above passes against Postgres, on parallel connections
- [ ] The cap, the claim of an offer and the media limits hold on parallel connections, also for a user with no row yet
- [ ] The driver and Drizzle are imported only under `storage/postgres/`
- [ ] Every function, class and schema this ticket exports has a unit test, failure paths included
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-37c-postgres-adapter-inbox-media.md` passes

## Out of scope

- `Records` and `Spaces` (P3-38), RLS and grants, read replicas, Citus runs

## Open questions

_None._

## Log

### 2026-12-24 — Claude Opus 5.6 — Planner

Split from P3-37b.
