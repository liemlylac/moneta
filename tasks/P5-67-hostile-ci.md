---
id: P5-67
title: Enforce attack coverage in the default CLI test run
phase: 5′
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-62, P5-63, P5-64, P5-65, P5-66]
allowed_paths:
  - apps/cli/test/hostile-ci.test.ts
allow_protected: []
verify:
  - test -s apps/cli/test/hostile-ci.test.ts
  - pnpm -F @moneta/cli exec vitest run test/hostile-ci.test.ts --passWithNoTests=false
  - pnpm -F @moneta/cli test
  - pnpm -F @moneta/cli typecheck
max_diff_lines: 400
roadmap:
  - Hostile-server suite, a lying test double of the API, one CI test per attack in client-verification.md, each asserting the expected warning
claimed_by:
branch:
attempts: 0
---

## Goal

Enforce attack coverage in the default CLI test run.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/client-verification.md` § Hostile-server tests
- `docs/client-verification.md` § Warning catalogue
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-62`, `P5-63`, `P5-64`, `P5-65`, `P5-66` before starting.

## Requirements

1. Add a coverage test tying each hostile-server table row to exactly one runnable case in the five groups, with named variants where necessary.
2. Include the suite in normal CLI Vitest discovery under the existing CI pnpm test job.
3. Do not edit existing test files or require Compose.
4. The manifest is static, with each test importing its row identifier and the coverage test checking all groups across files.
5. Do not rely on Vitest sharing mutable state across workers.
6. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
7. Tick only the listed ROADMAP item once all its software criteria pass. Leave other boxes unchanged.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`, `vite`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Removing a case, duplicating its ID or omitting its assertions fails the suite.
- [ ] Run each actual attack and its honest control.
- [ ] Confirm every expected silent or unchanged result too.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Run all five hostile groups under the normal test command. Add only the new coverage test.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-67-hostile-ci.md` passes.

## Out of scope

- Physical devices, hardware keys, production credentials and styled UI.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Owns the listed ROADMAP completion check after the component tickets land.
