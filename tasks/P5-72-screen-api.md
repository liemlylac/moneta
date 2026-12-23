---
id: P5-72
title: Publish the screen model and presentation helpers
phase: 5
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-02, P5-03, P5-04, P5-05, P5-06, P5-07, P5-70]
allowed_paths:
  - packages/sync-core/src/index.ts
  - packages/sync-core/test/screen-api.test.ts
  - packages/sync-core/test/e2e/screen-api.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/screen-api.test.ts && test -s packages/sync-core/test/e2e/screen-api.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/screen-api.test.ts test/e2e/screen-api.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P5-72-screen-api
attempts: 2
---

## Goal

Publish the screen model and presentation helpers.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5 and Phase 5′
- `docs/sync-protocol.md` § First sync on a new device
- `docs/architecture.md` § Components and Decision index
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-02`, `P5-03`, `P5-04`, `P5-05`, `P5-06`, `P5-07`, `P5-70` before starting.

## Requirements

1. Expose the model and pure helpers through the single sync-core entry.
2. Compose progress counts with labels, security level, history and visibility descriptions.
3. Use explicit exports to avoid pulling a session implementation into the skeleton.
4. No import of a driver or platform UI toolkit.
5. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] A root-import test navigates the fixture model, safely renders large amounts and checks reset and invalid form handling without opening any socket.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-72-screen-api.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.

### 2026-12-23 — claude-sonnet-5-6 — Executor

Published the model and the six presentation helpers, with their types, by name from `src/index.ts`;
the two `export *` lines became named exports of the same v1 names. Gate passes (`attempts: 2`).
Mutations (dropped value or type, `export *`, extra module, `node:net` import, fetch on import or in
a helper, wrong binding) each fail vitest or typecheck.
Readings: requirement 2 ("compose") is met by publishing the helpers for the caller to compose, with
no new function; the flow is composed in the e2e test. "Session, storage and network code" means
implementations: the existing v1 exports (throwing stubs, `SyncStorage`/`SyncTransport` types) stay,
since removing them breaks the workspace tests; `local/` and `sync/` are not published.
For the reviewer: `members` has its own removal notice in `SCREENS` with other wording than
`removalText()` (both from earlier tickets, not editable here).

### 2026-12-23 — Codex gpt-6.3-astra — Reviewer: APPROVE (97dc924)

15 runtime values and 14 type exports verified, no driver or platform import behind them. Edge case EC-295; P5-38 may
now edit the export list test. Orchestrator gate pass before the merge.
