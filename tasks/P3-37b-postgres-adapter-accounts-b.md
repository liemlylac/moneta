---
id: P3-37b
title: Postgres adapter for Users, Devices, Keys, UserSpaces and Media
phase: 3
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-37, P3-33, P3-34, P3-51, P3-52, P3-53]
allowed_paths:
  - apps/api/src/storage/postgres/index.ts
  - apps/api/src/storage/postgres/users.ts
  - apps/api/src/storage/postgres/devices.ts
  - apps/api/src/storage/postgres/keys.ts
  - apps/api/src/storage/postgres/user-spaces.ts
  - apps/api/src/storage/postgres/media.ts
  - apps/api/test/storage/postgres/accounts.test.ts
allow_protected: []
verify:
  - docker compose up -d --wait postgres
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run --config vitest.pg.config.ts test/storage/postgres/accounts.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 700
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Postgres implementations of the user-partitioned ports, accepted only when the P3-33 and P3-34
conformance suites pass against them unchanged, concurrency tests included.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #1, #3, #11, #16, #22
- `docs/server.md` § Storage ports (rules 1-5), § Scaling
- `apps/api/src/storage/ports/*`, `apps/api/src/storage/memory/*`, `apps/api/test/storage/conformance/*` (P3-31, P3-33, P3-34)
- `apps/api/src/storage/postgres/*` (P3-36, P3-37) — pool, error mapping, the registration in `index.ts`

## Requirements

1. Implement `Users`, `Devices` (with refresh-token families), `Keys`, `UserSpaces` and `Media` against
   the P3-36 schema and add them to the `Storage` the postgres factory returns.
2. Each port method is one statement or one short transaction touching one `user_id` partition;
   refresh token `rotate`, escrow `recordWrongAttempt` and `confirmPendingEscrow` and quota `addToQuota` use conditional SQL
   (CAS / atomic increment), never read-then-write in the app.
3. Errors are mapped with the P3-37 `errors.ts`; no SQL or parameter text reaches logs.
4. `accounts.test.ts` runs the P3-33 and P3-34 suites against a real Postgres (fresh schema per run).

## Acceptance criteria

- [ ] Every suite of P3-33 and P3-34 passes unchanged against Postgres, including: refresh-token
      reuse race, escrow attempt-counter race, quota race
- [ ] Revoking a device twice appends the outbox entry once, in the same transaction as the revocation
- [ ] `grep -rn "from 'pg'\|drizzle-orm" apps/api/src` matches only under `storage/postgres/`
- [ ] Every function, class and schema this ticket exports has a unit test, failure paths included
- [ ] `scripts/ai/gate.sh tasks/P3-37b-postgres-adapter-accounts-b.md` passes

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
