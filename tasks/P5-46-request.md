---
id: P5-46
title: Send validated requests with fresh device proofs
phase: 5
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-08, P5-17, P2b-11]
allowed_paths:
  - packages/sync-core/src/client/request.ts
  - packages/sync-core/test/request.test.ts
  - packages/sync-core/test/e2e/request.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/request.test.ts && test -s packages/sync-core/test/e2e/request.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/request.test.ts test/e2e/request.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P5-46-request
attempts: 0
---

## Goal

Send validated requests with fresh device proofs.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5 and Phase 5′
- `docs/identity-and-auth.md` § DPoP and Devices
- `docs/client-api.md` § Conventions and Auth
- `docs/sync-protocol.md` § The offline queue and Errors
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-08`, `P5-17`, `P2b-11` before starting.

## Requirements

1. Implement an injected HTTP client over Endpoint and ErrorBody.
2. Bind method, normalized URL, nonce and token to fresh createDpopProof calls with the session DeviceKeyStore.
3. Validate inputs and responses with catalogue schemas, strip unknown open fields and keep signed objects closed.
4. Handle nonce challenge and rotating refresh without duplicate concurrent refresh or sending credentials to another origin.
5. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Verify proofs with software keys.
- [ ] Reject replay, wrong method or origin, malformed envelopes and denied uncertified calls.
- [ ] Parallel expired calls share one refresh and propagate failed rotation.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-46-request.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.
