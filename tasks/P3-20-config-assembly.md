---
id: P3-20
title: Config assembly: root schema, loadConfig(), example file check
phase: 3
status: todo
size: S
risk: low
tier: C
human_review: optional
depends_on: [P3-17, P3-18, P3-19]
allowed_paths:
  - apps/api/src/config/schema.ts
  - apps/api/src/config/index.ts
  - apps/api/test/config/schema.test.ts
  - apps/api/test/config/example.test.ts
  - apps/api/test/config/fixtures/*
  - moneta.example.yaml
allow_protected: []
verify:
  - pnpm -F @moneta/api exec vitest run test/config/schema.test.ts test/config/example.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
  - pnpm lint
max_diff_lines: 300
roadmap:
  - 3a `moneta.yaml` config + Zod validation of every key in `docs/configuration.md`, `_path` secrets
claimed_by:
branch:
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
   referenced secret files created in a temp dir.
4. Fixtures: a minimal valid file and one file per cross-section failure.

## Acceptance criteria

- [ ] `moneta.example.yaml` loads and yields the documented defaults for omitted keys
- [ ] Each cross-section rule has a failing fixture and a message naming the key
- [ ] An unknown top-level key fails with its name
- [ ] `loadConfig` of two files applies the merge order (shared first, instance last)
- [ ] `scripts/ai/gate.sh tasks/P3-20-config-assembly.md` passes

## Out of scope

- `SIGHUP` reload and reloadable-key tracking
- Using the config in the app (later tickets inject it)

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a.
