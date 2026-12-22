---
id: P5-61
title: Exercise the real verifier behind the lying transport
phase: 5′
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-59, P5-60, P5-77]
allowed_paths:
  - apps/cli/test/support/hostile-driver.ts
  - apps/cli/test/support/hostile-driver-fixtures.ts
  - apps/cli/test/hostile-driver.test.ts
  - apps/cli/test/e2e/hostile-driver.test.ts
allow_protected: []
verify:
  - test -s apps/cli/test/hostile-driver.test.ts && test -s apps/cli/test/e2e/hostile-driver.test.ts
  - pnpm -F @moneta/cli exec vitest run test/hostile-driver.test.ts test/e2e/hostile-driver.test.ts --passWithNoTests=false
  - pnpm -F @moneta/cli typecheck
max_diff_lines: 480
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Exercise the real verifier behind the lying transport.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/client-verification.md` § Hostile-server tests
- `docs/client-verification.md` § Record pipeline
- `docs/sync-protocol.md` § Cursor, Pull and Record entries
- `docs/sync-protocol.md` § Push and Push result
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-59`, `P5-60`, `P5-77` before starting.

## Requirements

1. Attach the P5-60 interceptor below DTO validation and the normal CLI warning channel above the public engine.
2. Provide runAttack with full resync, restart, state snapshot and observed write hooks.
3. Supply signed multi-party fixtures for competing transitions and joiner replay.
4. No real auth server required.
5. Verify that the shared directory and replay setup uses real local certificates, with DPoP access simulated only at the transport boundary.
6. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`, `vite`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Honest control reaches derived state and a deliberate ciphertext flip yields W3 through actual request parsing.
- [ ] Fail if the interceptor was unused, warnings were injected or the verifier was bypassed.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-61-hostile-driver.md` passes.

## Out of scope

- Physical devices, hardware keys, production credentials and styled UI.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.
