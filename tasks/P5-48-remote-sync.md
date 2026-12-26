---
id: P5-48
title: Bind authenticated sync, spaces and directory calls
phase: 5
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-18, P5-19, P5-46, P2b-13, P5-12, P5-86]
allowed_paths:
  - packages/sync-core/src/client/remote-sync.ts
  - packages/sync-core/test/remote-sync.test.ts
  - packages/sync-core/test/e2e/remote-sync.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/remote-sync.test.ts && test -s packages/sync-core/test/e2e/remote-sync.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/remote-sync.test.ts test/e2e/remote-sync.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by: codex
branch: task/P5-48-remote-sync
attempts: 0
---

## Goal

Bind authenticated sync, spaces and directory calls.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5 and Phase 5′
- `docs/sync-protocol.md` § Cursor, Pull and Record entries
- `docs/sync-protocol.md` § Push and Push result
- `docs/client-api.md` § Keys and Devices
- `docs/client-api.md` § Spaces, Users and Contacts
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-18`, `P5-19`, `P5-46`, `P2b-13` before starting.

## Requirements

1. Adapt the P5-46 request client to the engine transport and directory ports.
2. Use registered sync and messages endpoints, list user spaces, obtain signed key data with schema byte conversion and compare member hints.
3. Treat missing indexes as hints only.
4. Never grant membership or discard verified data from a listing.
5. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
8. Pin each space's `kind` in the `TrustStore` when first seen (a kind the client created is pinned by its creator first). A later different served value emits `space_kind_changed` and the pinned kind stays in use.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] A contract double exercises forward, backward, push, directory omission, server-added member, unknown certificate fetch and a stale space index.
- [ ] Invalid siblings do not stall the next page.
- [ ] After a restart a listing that flips `ledger` to `chat` warns once per change and records are still judged as `ledger`.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-48-remote-sync.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.

### 2026-12-22 — Claude — Planner (review round 1)

Orchestrator decision: client-side kind pin. A lie at first sight stays EC-127.

### 2026-12-23 — Claude Opus 5.6 — Planner

From the P5-46 executor: `RequestError` keeps `code` and `retryable`, not the raw reply. A push answer without
`seq` arrives as `invalid_response`, so this ticket must turn that code into W12.
