---
id: P5-77
title: Expose discovery and authenticated transport adapters
phase: 5
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-38, P5-47, P5-48]
allowed_paths:
  - packages/sync-core/src/index.ts
  - packages/sync-core/test/transport-api.test.ts
  - packages/sync-core/test/e2e/transport-api.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/transport-api.test.ts && test -s packages/sync-core/test/e2e/transport-api.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/transport-api.test.ts test/e2e/transport-api.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Expose discovery and authenticated transport adapters.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5 and Phase 5′
- `docs/identity-and-auth.md` § Discovery and self-hosting and Discovery document
- `docs/identity-and-auth.md` § DPoP and Devices
- `docs/sync-protocol.md` § Cursor, Pull and Record entries
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-38`, `P5-47`, `P5-48` before starting.

## Requirements

1. Export the discovery and remote transport factories, typed HTTP and pin ports through sync-core/src/index.ts.
2. Ensure the CLI can provide a test interceptor below parsing and applications can supply a real HTTP implementation.
3. No new endpoints.
4. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
5. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Root-only test discovers a delegated server and pulls a genuine row.
- [ ] Invalid discovery prevents authenticated calls and malformed siblings remain isolated.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-77-transport-api.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.
