---
id: P5-57
title: Remove a member and revoke software devices
phase: 5′
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-19, P5-29, P5-46, P2b-12, P5-82, P5-84, P2b-05a, P1b-39, P1b-47, P2b-18]
allowed_paths:
  - packages/sync-core/src/client/revoke.ts
  - packages/sync-core/test/revoke.test.ts
  - packages/sync-core/test/e2e/revoke.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/revoke.test.ts && test -s packages/sync-core/test/e2e/revoke.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/revoke.test.ts test/e2e/revoke.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Remove a member and revoke software devices.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/crypto-spec.md` § Device certificate and Device revocation
- `docs/crypto-spec.md` § Keyring and epochs, Replay and Concurrent transitions
- `docs/spaces.md` § Spaces and Chat
- `docs/client-api.md` § Keys and Devices
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-19`, `P5-29`, `P5-46`, `P2b-12` before starting.

## Requirements

1. Implement member removal as a ledger transition mirrored to the chat of the trusted `linked_chat` through P5-82, both with new epochs; never pick the chat from `parentSpaceId`.
2. Separately support retired and compromised device actions with signed cutoffs, directory publication and verified personal records.
3. Use rotateCompromised and injected backup and re-certification callbacks; space rotations are the obligations of P5-84.
4. Persist incomplete work and expose W8.
5. Deny removing the last room admin.
6. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
7. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
8. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] A removed member fails to open both spaces after rotation.
- [ ] Device revocation rejects later devSeq, retains earlier history and never silently finishes a partial compromised rotation.
- [ ] A fresh device (empty mirror, synced once) removes a member and both ledger and chat get a new epoch; a forged `parentSpaceId` pointing at another chat changes nothing in that chat.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-57-revoke.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.

### 2026-12-22 — Claude — Planner (review round 1)

Findings 1 and 2: mirroring and required epochs come from P5-82 and P5-84.
