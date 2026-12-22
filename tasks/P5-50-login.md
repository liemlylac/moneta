---
id: P5-50
title: Run the email OPAQUE and device session exchange
phase: 5′
status: blocked
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-46, P5-47, P2b-11]
allowed_paths:
  - packages/sync-core/src/client/login.ts
  - packages/sync-core/test/login.test.ts
  - packages/sync-core/test/e2e/login.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/login.test.ts && test -s packages/sync-core/test/e2e/login.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/login.test.ts test/e2e/login.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Run the email OPAQUE and device session exchange.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/identity-and-auth.md` § Login and After login
- `docs/client-api.md` § Conventions and Auth
- `docs/identity-and-auth.md` § DPoP and Devices
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-46`, `P5-47`, `P2b-11` before starting.

## Requirements

1. Implement registerEmail and loginEmail through catalogue endpoints using the approved canonical login identity in @moneta/crypto and a software DPoP key.
2. Handle registration policy and session allow-list, rotate and logout via the session port.
3. Separate login from device certification and key restoration.
4. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
5. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
6. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] A protocol fixture completes signup and login.
- [ ] Wrong password, fake response, blocked registration and uncertified access fail.
- [ ] No raw password or derived encryption key crosses the API.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-50-login.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

P5-50 needs the P2b-05a Q1 crypto follow-up. The current opaque.ts still binds the login client to userId. Add the actual follow-up ID to depends_on and require it done before release. Do not implement the identity change in a client.

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.
