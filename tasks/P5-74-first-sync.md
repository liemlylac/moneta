---
id: P5-74
title: Show real first-sync progress on the web
phase: 5
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-38, P5-71]
allowed_paths:
  - apps/web/src/first-sync.ts
  - apps/web/src/main.ts
  - apps/web/test/first-sync.test.ts
  - apps/web/test/e2e/first-sync.test.ts
allow_protected: []
verify:
  - test -s apps/web/test/first-sync.test.ts && test -s apps/web/test/e2e/first-sync.test.ts
  - pnpm -F @moneta/web exec vitest run test/first-sync.test.ts test/e2e/first-sync.test.ts --passWithNoTests=false
  - pnpm -F @moneta/web build
  - pnpm -F @moneta/web typecheck
max_diff_lines: 400
roadmap:
  - First-sync progress screen
claimed_by:
branch:
attempts: 0
---

## Goal

Show real first-sync progress on the web.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5 and Phase 5′
- `docs/sync-protocol.md` § First sync on a new device
- `docs/sync-protocol.md` § Cursor, Pull and Record entries
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-38`, `P5-71` before starting.

## Requirements

1. Add a development first-sync view to the web registry.
2. Subscribe to pullLoop progress with the shared advanceProgress and progressText.
3. Unsubscribe on logout, unmount or space switch.
4. Separate downloaded and verified counts, show unknown totals honestly, handle chat first page and report failures without exposing payloads.
5. Use a software transport fixture with real page processing.
6. Use an injected DOM port with a lightweight fake in Vitest and exercise real controls in a local browser. No additional DOM package.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
8. Tick only the listed ROADMAP item once all its software criteria pass. Leave other boxes unchanged.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`, `vite`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Drive multiple pages, rejected entries, retry, reset and completion through the engine and DOM harness.
- [ ] Include a deterministic 50k counter run and check that abandoned sessions cannot update the screen.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-74-first-sync.md` passes.

## Out of scope

- Physical devices, hardware keys, production credentials and styled UI.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Owns the listed ROADMAP completion check after the component tickets land.
