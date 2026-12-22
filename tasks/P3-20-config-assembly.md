---
id: P3-20
title: Config assembly: root schema, loadConfig(), example file check
phase: 3
status: done
size: M
risk: low
tier: B
human_review: optional
depends_on: [P3-16, P3-17, P3-18, P3-19, P3-19b]
allowed_paths:
  - apps/api/src/config/schema.ts
  - apps/api/src/config/index.ts
  - apps/api/src/config/config.module.ts
  - apps/api/test/config/config-module.test.ts
  - apps/api/test/config/schema.test.ts
  - apps/api/test/config/example.test.ts
  - apps/api/test/config/fixtures/*
  - moneta.example.yaml
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/config/schema.test.ts test/config/example.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 450
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P3-20-config-assembly
attempts: 0
---

## Goal

`loadConfig(paths)` returns one fully validated, typed `MonetaConfig` (or throws a `ConfigError`),
and `moneta.example.yaml` is proven valid by a test so docs and code cannot drift silently.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #25
- `docs/configuration.md` § Conventions, § Full example, § Per-instance file
- `apps/api/src/config/*` (P3-17..P3-19) — sections, `readConfigFiles`, `resolveSecretPaths`
- `moneta.example.yaml`

## Requirements

1. `schema.ts`: `monetaConfigSchema` = every section as a strict top-level key; the per-instance
   file's `instance` block is part of the same merged object. Cross-section rules:
   `storage.driver: memory` is rejected unless the instance `roles` is `[all]` (it cannot be
   shared between processes); `registration.enabled` with `requires_email_verification` needs an
   `email` section; `sso.native.*.enabled` with empty `client_ids` is allowed.
2. `index.ts`: `loadConfig(paths: string[]): Promise<MonetaConfig>` = read, merge, resolve secret
   paths (all sections' lists), parse; no environment access.
3. `moneta.example.yaml` kept in sync with the full example of `docs/configuration.md`
   (fix its key names if the test finds drift); a test loads it through `loadConfig` with the
   referenced secret files created in a temp dir. The example follows the key tables, not the
   docs' full example, where they differ: `escrow.max_password_attempts`, not `max_pin_attempts`
   (P3-18 rejects the latter).
4. `config.module.ts`: the one owner of config injection into Nest. `CONFIG` is the injection
   token and `ConfigModule.forRoot(config: MonetaConfig)` a global dynamic module providing it by
   value; every later ticket reads config through `@Inject(CONFIG)` and never loads it itself.
   The boot sequence (P3-30) passes it to `createApp({ modules })`.
5. Fixtures: a minimal valid file and one file per cross-section failure. Secret `*_path` values
   in fixtures and in `moneta.example.yaml` are relative; the tests rewrite them to absolute
   temp-dir paths before loading, so the suite does not depend on the working directory.

## Acceptance criteria

- [x] `moneta.example.yaml` loads and yields the documented defaults for omitted keys
- [x] Each cross-section rule has a failing fixture and a message naming the key
- [x] An unknown top-level key fails with its name
- [x] `loadConfig` of two files applies the merge order (shared first, instance last)
- [x] `ConfigModule.forRoot(config)` makes `@Inject(CONFIG)` resolve to that object in a test app
      built with `createApp({ modules })`; two apps get independent configs
- [x] Every function, class and schema this ticket exports has a unit test, failure paths included
- [x] `scripts/ai/gate.sh tasks/P3-20-config-assembly.md` passes

## Out of scope

- `SIGHUP` reload and reloadable-key tracking
- Using the config in the app beyond providing the token (later tickets inject it)

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a.

### 2026-12-22 — Claude — Planner (review round 1)

Tier C to B (Nest module). Added `ConfigModule` / `CONFIG` as the single owner of config injection (P3-24, P3-25, P3-29 and the boot read it from here). Depends on P3-19b. The ROADMAP box 3a is ticked by P3-32.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 9: `--fail-if-no-match` on verify; export tests required.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

`loadConfig`, root schema and `ConfigModule` added; example secret paths made relative (R5), so they
resolve against the process working directory. Readings: memory needs `roles` exactly `[all]`; the
email rule reports `email.from` (null = section unused). Docs keys `max_devices_per_user` and
`max_members_per_space` stay rejected until P3-45.

### 2026-12-22 — Claude Sonnet 5.6 — Reviewer

APPROVE at 2fec4b8, confirmed by the orchestrator. 7/7 mutants killed; no secret value reaches an error message. Follow-ups: P3-46, EC-180.
