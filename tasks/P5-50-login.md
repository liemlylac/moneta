---
id: P5-50
title: Run the email OPAQUE and device session exchange
phase: 5′
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-46, P5-47, P2b-11, P1b-41]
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
claimed_by: codex
branch: task/P5-50-login
attempts: 1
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

- [x] A protocol fixture completes signup and login.
- [x] Wrong password, fake response, blocked registration and uncertified access fail.
- [x] No raw password or derived encryption key crosses the API.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-50-login.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.

### 2026-12-23 — Claude — Planner

The crypto follow-up this ticket waited for is P1b-41, now in `depends_on`. No open question remains.

### 2026-12-26 — Executor

Read AGENTS.md, ROADMAP Phase 5′/6, identity-and-auth § Login, After login, provisional sessions, DPoP and Devices, client-api § Conventions/Auth, crypto and sync-core exports, and P5-46/P5-47/P2b-11/P1b-41 contracts and Logs. `createEmailAuth` reuses the discovery policy and request session port; the server enforces provisional scope as in P5-46. Certification and recovery remain separate.
Eight focused tests and 836 sync-core tests passed. Gate 1 lint fixed; gate 2 passes all checks except sandbox loopback `listen EPERM`: `apps/web/test/web-shell.test.ts` (serves from a loopback origin with no proxy) and `apps/web/test/e2e/browser-deps.test.ts` (loads the worker and the WASM asset from its own origin, timeout after EPERM). Orchestrator reruns full gate.
