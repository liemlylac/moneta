---
id: P3-19b
title: Config sections: media, presence, push, federation, retention, observability, caches, admin
phase: 3
status: done
size: M
risk: low
tier: B
human_review: optional
depends_on: [P3-17]
allowed_paths:
  - apps/api/src/config/sections/media.ts
  - apps/api/src/config/sections/presence.ts
  - apps/api/src/config/sections/push.ts
  - apps/api/src/config/sections/federation.ts
  - apps/api/src/config/sections/retention.ts
  - apps/api/src/config/sections/observability.ts
  - apps/api/src/config/sections/caches.ts
  - apps/api/src/config/sections/admin.ts
  - apps/api/test/config/sections-infra-b.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/config/sections-infra-b.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 500
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P3-19b-config-sections-infra-b
attempts: 1
---

## Goal

Zod schemas, with the documented defaults, for the remaining sections of `moneta.yaml`, so every
key of `docs/configuration.md` has a validator before P3-20 assembles the root.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #3, #20, #25, #26
- `docs/configuration.md` § `media`, `presence` and ephemeral events, `push`, `federation`,
  `retention`, `observability`, `caches`, `admin`
- `apps/api/src/config/sections/server.ts` (P3-17) — the pattern

## Requirements

1. One file per section: `<name>Schema` (`.strict()`), inferred type, `secretPaths`
   (`media.s3.secret_access_key`, `admin.*` secrets, …).
2. `media.driver` is `local` or `s3` with its block required; sizes through `size()`.
3. `push`: no key can enable content in payloads (the schema has no such key — INVARIANT #20).
4. `observability.logging.format` is `json` or `text`; `logging.modules` maps a module name to a
   level; `metrics.listen.bind` defaults to `127.0.0.1`. `observability.error_reporting` keeps its
   documented keys but is not read by anything in 3a (P3-23 drops error reporting until P3-41).
5. `federation` keys exist (Phase 11) and validate, but nothing reads them yet.

## Acceptance criteria

- [x] Each section parses `{}` (or its documented minimum) to the documented defaults
- [x] Failing-input tests: `media.driver: s3` without an `s3` block, a bad log format, a
      `metrics.listen.bind` default check, an unknown key (including a push key that would enable
      content)
- [x] Secret fields are in `secretPaths`; a test asserts every key ending `_secret`, `_password`
      or `_key` in any schema of this ticket is listed there
- [x] Every function, class and schema this ticket exports has a unit test, failure paths included
- [x] `scripts/ai/gate.sh tasks/P3-19b-config-sections-infra-b.md` passes

## Out of scope

- Using any value (media, push and federation wiring are later tickets), the root schema (P3-20)

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner (review round 1)

Split out of P3-19 (diff size).

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 9: `--fail-if-no-match` on verify; export tests required.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Eight section files (`presence.ts` also has `ephemeral` and the shared `interval`). First gate run failed only on diff size.
Readings: s3 needs `endpoint`, `bucket`, `region`, credentials optional (as in the full example), `force_path_style` false;
TLS `1.2` or `1.3`, number or string; `tombstone_purge_after` at least `90d` (INVARIANT #10) — reviewer please check;
`metrics.listen.bind` is one IP; only `media.s3.secret_access_key` is secret (`admin` has none).

### 2026-12-22 — Claude Sonnet 5.6 — Reviewer

APPROVE at a4a5a21, confirmed by the orchestrator. Keys and defaults complete, 90d floor follows INVARIANT #10. 8/8 mutants killed. Edge case EC-179.
