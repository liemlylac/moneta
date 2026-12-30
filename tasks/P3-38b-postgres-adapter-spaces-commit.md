---
id: P3-38b
title: Postgres adapter for Spaces and the atomic transition step
phase: 3
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-38, P3-35b]
allowed_paths:
  - apps/api/src/storage/postgres/records.ts
  - apps/api/src/storage/postgres/spaces.ts
  - apps/api/src/storage/postgres/index.ts
  - apps/api/test/storage/postgres/spaces.test.ts
  - ROADMAP.md
allow_protected: []
verify:
  - docker compose up -d --wait postgres
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run --config vitest.pg.config.ts test/storage/postgres/spaces.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run --config vitest.pg.config.ts test/storage/postgres/records.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 400
roadmap:
  - 3b Storage ports + `in-memory` adapter + conformance suite (D23)
claimed_by: codex
branch: task/P3-38b-postgres-adapter-spaces-commit
attempts: 0
---

## Goal

The transition step and `Spaces` on Postgres, accepted when the P3-35b suite passes unchanged. Last
ticket of 3b.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #22, #27
- `docs/server.md` § Storage ports, § Scaling
- `apps/api/src/storage/ports/*`, `test/storage/conformance/spaces.ts` (P3-35b)
- `apps/api/src/storage/postgres/records.ts` (P3-38), `schema/*` (P3-36)

## Requirements

1. The transition is applied inside the `commit` transaction of P3-38: `spaces` (epoch, revision),
   `space_members` and `space_outbox` commit or roll back with the records.
2. `Spaces.get` reads one consistent snapshot.
3. The adapter offers the `onStep` test hook of P3-35b.

## Acceptance criteria

- [ ] The P3-35b suite passes unchanged against Postgres, concurrency and failure injection included
- [ ] The P3-38 records tests still pass
- [ ] CI runs both files through `test:pg`
- [ ] ROADMAP box 3b ticked in this commit
- [ ] Every export of this ticket has a test, failure paths included
- [ ] `scripts/ai/gate.sh tasks/P3-38b-postgres-adapter-spaces-commit.md` passes

## Out of scope

- Push/pull endpoints, RLS, Citus runs

## Open questions

_None._

## Log

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Split out of P3-38 for review finding 3; now the last ticket of the 3b group.

### 2026-12-23 — Claude Opus 5.6 — Planner (from the P3-35b review)

This ticket also closes the gaps the review left in the conformance suite, all of which a Postgres adapter
could fail unseen: version 2 of a record after genesis, after a stored competitor and after a mixed retry
batch is refused; an ordinary push concurrent with a member removal; an outbox append that fails inside the
record transaction leaves nothing stored; outbox events and members are compared without order; `setup`
resets the database. Raise `allowed_paths` for `apps/api/test/storage/conformance/spaces.ts` if missing.
