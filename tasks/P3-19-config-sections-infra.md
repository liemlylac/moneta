---
id: P3-19
title: Config sections: rate_limits, limits, storage, redis, media, presence, push, federation, retention, observability, caches, admin
phase: 3
status: todo
size: M
risk: low
tier: B
human_review: optional
depends_on: [P3-17]
allowed_paths:
  - apps/api/src/config/sections/rate-limits.ts
  - apps/api/src/config/sections/limits.ts
  - apps/api/src/config/sections/storage.ts
  - apps/api/src/config/sections/redis.ts
  - apps/api/src/config/sections/media.ts
  - apps/api/src/config/sections/presence.ts
  - apps/api/src/config/sections/push.ts
  - apps/api/src/config/sections/federation.ts
  - apps/api/src/config/sections/retention.ts
  - apps/api/src/config/sections/observability.ts
  - apps/api/src/config/sections/caches.ts
  - apps/api/src/config/sections/admin.ts
  - apps/api/test/config/sections-infra.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api exec vitest run test/config/sections-infra.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
  - pnpm lint
max_diff_lines: 650
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Zod schemas, with the documented defaults, for the remaining sections of `moneta.yaml`, so
every key of `docs/configuration.md` has a validator before P3-20 assembles the root.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #3, #25, #26
- `docs/configuration.md` § `rate_limits`, `limits`, `storage`, `redis`, `media`, `presence`, `push`, `federation`, `retention`, `observability`, `caches`, `admin`
- `docs/server.md` § Scaling (D20 shard keys), § Least privilege (`role_credentials`)
- `apps/api/src/config/sections/server.ts` (P3-17) — the pattern

## Requirements

1. One file per section: `<name>Schema` (`.strict()`), inferred type, `secretPaths`
   (`storage.postgres.password`, `storage.postgres.role_credentials.*.password`,
   `redis.password`, `media.s3.secret_access_key`, …).
2. `rate_limits`: every bucket of the table has the shape `{ per_second, burst_count }` with the
   documented default; a bucket with `per_second <= 0` or `burst_count < 1` is rejected;
   `exempt_ips` are CIDRs (validated), `exempt_users` strings.
3. `limits`: sizes through `size()`; `max_records_per_push` and `max_pull_page` are capped at the
   protocol ceiling 500 (a larger value is an error, per the table notes).
4. `storage.driver` is `postgres` or `memory`; the `postgres` block is required only for
   `postgres`; `postgres.pool.min <= max`. `media.driver` is `local` or `s3` with its block required.
   `redis.cluster_nodes` and `host` are mutually exclusive with `path`.
5. `push`: no key can enable content in payloads (the schema has no such key — INVARIANT #20).
   `observability.logging.format` is `json` or `text`; `metrics.listen.bind` defaults to
   `127.0.0.1`.
6. `federation` keys exist (Phase 11) and validate, but nothing reads them yet.

## Acceptance criteria

- [ ] Each section parses `{}` (or its documented minimum) to the documented defaults
- [ ] Failing-input tests: bad bucket, `max_pull_page: 501`, `postgres` driver without a
      `postgres` block, pool `min > max`, `redis.path` plus `host`, an unknown key
- [ ] Secret fields are in `secretPaths`; a test asserts every key ending `_secret`, `_password`
      or `_key` in any schema of this ticket is listed there
- [ ] `scripts/ai/gate.sh tasks/P3-19-config-sections-infra.md` passes

## Out of scope

- Using any value (Redis, storage and media wiring are later tickets)
- The root schema (P3-20)

## Open questions

- `docs/configuration.md` names the test driver `memory`; `ROADMAP.md` and `docs/server.md` say
  `in-memory`. This ticket follows `configuration.md` (`memory`); the in-memory adapter ticket
  (P3-30) uses the same literal.

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a.
