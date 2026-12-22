---
id: P5-31
title: Correlate push results and preserve refused work
phase: 5
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-12, P5-17, P5-14]
allowed_paths:
  - packages/sync-core/src/sync/push-result.ts
  - packages/sync-core/test/push-result.test.ts
  - packages/sync-core/test/e2e/push-result.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/push-result.test.ts && test -s packages/sync-core/test/e2e/push-result.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/push-result.test.ts test/e2e/push-result.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by: codex
branch: task/P5-31-push-result
attempts: 0
---

## Goal

Correlate push results and preserve refused work.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § Push and Push result
- `docs/sync-protocol.md` § The offline queue and Errors
- `docs/crypto-spec.md` § Integrity against a withholding server
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-12`, `P5-17`, `P5-14` before starting.

## Requirements

1. Implement reconcilePush for an immutable attempt and raw reply.
2. Parse PushResult and correlate length, order and IDs before mutation.
3. Apply row, stub, refused_stub and refused to the exact queued copies only.
4. Record W12 for refusal or missing seq, preserve unknown reasons as refused per spec and retry malformed replies unchanged.
5. Keep a receipt separate from actually served evidence.
6. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
7. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
8. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Mixed outcomes, mismatched IDs, short arrays, concurrent newer dirty version, fabricated seq and retryable unknown_format are covered.
- [ ] A stored refused stub cannot be resent as the original.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-31-push-result.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.
