---
id: P5-78
title: Connect the durable scheduler to the public client
phase: 5
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-33, P5-77]
allowed_paths:
  - packages/sync-core/src/index.ts
  - packages/sync-core/src/sync/scheduler-api.ts
  - packages/sync-core/src/engine.ts
  - packages/sync-core/test/scheduler-api.test.ts
  - packages/sync-core/test/e2e/scheduler-api.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/scheduler-api.test.ts && test -s packages/sync-core/test/e2e/scheduler-api.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/scheduler-api.test.ts test/e2e/scheduler-api.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Connect the durable scheduler to the public client.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § Push and Push result
- `docs/sync-protocol.md` § The offline queue and Errors
- `docs/crypto-spec.md` § Integrity against a withholding server
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-33`, `P5-77` before starting.

## Requirements

1. Wire pushPending and retry scheduling into the public sync facade through an explicit injectable clock and transport.
2. Preserve manual control for CLI traces.
3. Keep the durable state and guards owned by the store.
4. Export through src/index.ts.
5. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
6. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] A root-only test observes signed offline enqueue, retry after lost acknowledgement, W12 on refusal and convergence after restart without calling private modules.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-78-scheduler-api.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.
