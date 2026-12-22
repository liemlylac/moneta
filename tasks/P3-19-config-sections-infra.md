---
id: P3-19
title: Config sections: rate_limits, limits, storage, redis
phase: 3
status: done
size: M
risk: low
tier: B
human_review: optional
depends_on: [P3-17]
allowed_paths:
  - apps/api/src/config/ceilings.ts
  - apps/api/src/config/sections/rate-limits.ts
  - apps/api/src/config/sections/limits.ts
  - apps/api/src/config/sections/storage.ts
  - apps/api/src/config/sections/redis.ts
  - apps/api/test/config/sections-infra.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/config/sections-infra.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 450
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P3-19-config-sections-infra
attempts: 2
---

## Goal

Zod schemas, with the documented defaults, for the rate-limit, request-limit, storage and Redis
sections of `moneta.yaml`. P3-19b covers the remaining infrastructure sections and P3-20
assembles the root.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #3, #25
- `docs/configuration.md` § `rate_limits`, `limits`, `storage`, `redis`
- `docs/server.md` § Scaling (D20 shard keys), § Least privilege (`role_credentials`)
- `apps/api/src/config/sections/server.ts` (P3-17) — the pattern

## Requirements

1. One file per section: `<name>Schema` (`.strict()`), inferred type, `secretPaths`
   (`storage.postgres.password`, `storage.postgres.role_credentials.*.password`,
   `storage.postgres.read_replicas[].password`, `redis.password`).
2. `rate_limits`: every bucket of the table has the shape `{ per_second, burst_count }` with the
   documented default; a bucket with `per_second <= 0` or `burst_count < 1` is rejected;
   `exempt_ips` are CIDRs (validated), `exempt_users` strings.
3. `limits`: sizes through `size()`; `max_records_per_push` and `max_pull_page` are capped at the
   protocol ceilings. The ceilings live in one file, `src/config/ceilings.ts`
   (`MAX_PUSH_RECORDS = 500`, `MAX_PULL_LIMIT = 500`, names as in `docs/configuration.md`), because
   `@moneta/protocol` does not exist yet; P3-42 replaces the file with the protocol's constants and
   adds a drift test. A larger value is an error, per the table notes.
4. `storage.driver` is `postgres` or `memory`; the `postgres` block is required only for
   `postgres`; `postgres.pool.min <= max`; `migrations.*` with its defaults.
5. `redis`: `path`, `cluster_nodes` and `host`/`port` follow `docs/configuration.md` § `redis`:
   `path` (Unix socket) overrides host/port, and `cluster_nodes` replaces `host`. None of these
   combinations is an error. The parsed value is normalised so exactly one connection form is
   set, with precedence `path`, then `cluster_nodes`, then `host`/`port`.

## Acceptance criteria

- [x] Each section parses `{}` (or its documented minimum) to the documented defaults
- [x] Failing-input tests: bad bucket, `max_pull_page: 501`, `max_records_per_push: 501`,
      `postgres` driver without a `postgres` block, pool `min > max`, an unknown key
- [x] `redis`: `path` plus `host` parses and the result is the socket form; `cluster_nodes` plus
      `host` parses and the result is the cluster form; `host` alone parses to host/port
- [x] Secret fields are in `secretPaths`; a test asserts every key ending `_secret`, `_password`
      or `_key` in any schema of this ticket is listed there
- [x] Every function, class and schema this ticket exports has a unit test, failure paths included
- [x] `scripts/ai/gate.sh tasks/P3-19-config-sections-infra.md` passes

## Out of scope

- `limits.max_members_per_space` (documented default 100, protocol cap 6) and the inbox keys P2b-05b
  adds (`inbox_message_ttl`, `max_inbox_message_size`, `max_inbox_messages_per_device`): P3-45
- The other sections (P3-19b), using any value (Redis and storage wiring are later tickets), the
  root schema (P3-20)

## Open questions

_None._

## Decisions

- `docs/configuration.md` names the test driver `memory`; `ROADMAP.md` and `docs/server.md` say
  `in-memory`. Planner default (recorded in `tasks/QUESTIONS.md`, plan-3): follow
  `configuration.md` (`memory`); the in-memory adapter ticket (P3-31) uses the same literal.
- Revisit if: the human prefers `in-memory`, or the spec docs are aligned the other way.

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a.

### 2026-12-22 — Claude — Planner (review round 1)

Split: the sections from `media` on moved to P3-19b (diff size). Redis rules now follow
`docs/configuration.md` instead of calling `path` / `cluster_nodes` mutually exclusive with
`host`. Hard-coded 500 ceilings sit in one file that P3-42 replaces.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 12: `limits.max_members_per_space` and the inbox limits moved to P3-45 (depends on
P2b-05b).

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Done; 2 failed gate runs (diff size, typecheck), test tables trimmed to fit. Own readings: `redis` parses to `connection: {kind: socket|cluster|tcp}`; `cluster_nodes` are unchecked non-empty strings; `postgres` host/database/user/password are required (no default), replicas take the connection keys only; `sslmode` takes the libpq values; `role_credentials` keys are the `instance.roles` names except `all`.

### 2026-12-22 — Claude Sonnet 5.6 — Reviewer

APPROVE at 6dde9c3, confirmed by the orchestrator. Keys, defaults, redis precedence and secretPaths verified. 8/8 mutants killed. Edge case EC-169.
