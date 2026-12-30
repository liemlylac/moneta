---
id: P5-33
title: Drain durable batches and limit redos per applied epoch
phase: 5
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-13, P5-18, P5-28, P5-29, P5-31, P5-32, P1b-43]
allowed_paths:
  - packages/sync-core/src/sync/push.ts
  - packages/sync-core/test/push.test.ts
  - packages/sync-core/test/e2e/push.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/push.test.ts && test -s packages/sync-core/test/e2e/push.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/push.test.ts test/e2e/push.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 480
roadmap: []
claimed_by: codex
branch: task/P5-33-push
attempts: 0
---

## Goal

Drain durable batches and limit redos per applied epoch.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § The offline queue and Errors
- `docs/sync-protocol.md` § Push and Push result
- `docs/crypto-spec.md` § Integrity against a withholding server
- `docs/crypto-spec.md` § Keyring and epochs, Replay and Concurrent transitions
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-13`, `P5-18`, `P5-28`, `P5-29`, `P5-31`, `P5-32` before starting.

## Requirements

1. Implement pushPending over signed queue attempts.
2. Respect batch limits, atomic transitions, exponential backoff, Retry-After and the P5-32 clarification.
3. Pull before redo, use redoAllowed and rewriteTarget, persist history across restart.
4. Perform one normal redo then at most one per new epoch.
5. Discard means signed deletion, refused transitions need v2 withdrawals and authorized redo, W18 waits for a safe key class.
6. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
7. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
8. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
9. The redo of a refused closing checkpoint keeps the removed devices of the original in `seen` (crypto-spec § Integrity rule 6, P5-29).

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Test lost response, stale offline epoch, accepted loser, refused row or stub, unknown_format and repeated refusals across restarts.
- [ ] Verify W12, W18, W22 and chain continuity with no dirty copy lost.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-33-push.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.

### 2026-12-26 — Claude Opus 5.6 — Planner

Requirement 9 from the P5-29 decision approved by the human.
