---
id: P5-60
title: Build a request-scoped lying API test double
phase: 5′
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-01, P5-08]
allowed_paths:
  - apps/cli/test/support/hostile-api.ts
  - apps/cli/test/support/hostile-api-fixtures.ts
  - apps/cli/test/hostile-api.test.ts
  - apps/cli/test/e2e/hostile-api.test.ts
allow_protected: []
verify:
  - test -s apps/cli/test/hostile-api.test.ts && test -s apps/cli/test/e2e/hostile-api.test.ts
  - pnpm -F @moneta/cli exec vitest run test/hostile-api.test.ts test/e2e/hostile-api.test.ts --passWithNoTests=false
  - pnpm -F @moneta/cli typecheck
max_diff_lines: 400
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-60-hostile-api
attempts: 0
---

## Goal

Build a request-scoped lying API test double.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/client-verification.md` § Hostile-server tests
- `docs/client-verification.md` § Warning catalogue
- `docs/crypto-spec.md` § Keyring and epochs, Replay and Concurrent transitions
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-01`, `P5-08` before starting.

## Requirements

1. Create a test-only scripted request interceptor with immutable baseline copies, per-request mutation by operation, actor and call number, captured warning sink and write spy.
2. Build genuine signed row, stub, certificate and transition fixtures via software keys.
3. Keep raw HTTP and DTO binding injected for later suites.
4. Supply a manifest keyed to all 38 attack descriptions.
5. Give the manifest a stable ordinal per attack in document order, numbered 1 through 38.
6. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
7. Use typed local operation keys only. P5-61 connects the port to the published catalogue, so this test kit needs no endpoint strings or private protocol imports.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`, `vite`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Test independent clients, mutation once, identical replay, restored honest response and propagated fixture error.
- [x] Compare the manifest with the attack table.
- [x] Verify authentic control signatures before mutation.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-60-hostile-api.md` passes.

## Out of scope

- Physical devices, hardware keys, production credentials and styled UI.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Took over from codex (claim only). Added `createHostileApi` (injected `honest` peer; mutation by
operation, actor, call; `baseline(n)` for replay; id-only warning sink and write spy), signed
fixtures and the 35-attack manifest, which a test compares with the doc table.

Prior art (from memory, not re-checked): MSW and nock (MIT), Polly.js (Apache-2.0) intercept HTTP
by URL; this ticket bans endpoint strings and leaves HTTP injected, so a small own port instead.

Readings: operation keys are `pull`, `push`, `directory`, `members`, `serverKey` (changeable in
P5-61); the write spy records client writes; the manifest holds description and ordinal only.
The stub fixture is version 1 of the row's record, served beside version 2 as `old`.

### 2026-12-22 — Claude Opus 5.6 — Reviewer: APPROVE

Read in full; gate passes. P2b-05a added W24 and three attack rows, so the manifest now has 38 entries
and the warning ids end at W24.
