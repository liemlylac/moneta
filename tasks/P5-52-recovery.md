---
id: P5-52
title: Confirm recovery words and restore a blank device
phase: 5′
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-46, P5-79, P2b-12]
allowed_paths:
  - packages/sync-core/src/client/recovery.ts
  - packages/sync-core/test/recovery.test.ts
  - packages/sync-core/test/e2e/recovery.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/recovery.test.ts && test -s packages/sync-core/test/e2e/recovery.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/recovery.test.ts test/e2e/recovery.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by: codex
branch: task/P5-52-recovery
attempts: 0
---

## Goal

Confirm recovery words and restore a blank device.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/crypto-spec.md` § Recovery, Device link and Recovery-key escrow
- `docs/identity-and-auth.md` § Login and After login
- `docs/client-api.md` § Keys and Devices
- `docs/identity-and-auth.md` § DPoP and Devices
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-46`, `P5-79`, `P2b-12` before starting.

## Requirements

1. Implement the recovery ceremony using generateRecoveryKey, recoveryEntropy, sealBackup and openBackup.
2. Require confirmation of two distinct random words selected through @moneta/crypto before allowing escrow setup and publication.
3. Restore owner-bound secrets only after login and verify public bindings before certifying a fresh software device.
4. Keep words and backup keys transient.
5. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Wrong confirmation or owner, corrupt backup and sixth device fail.
- [ ] A clean software device restores the same identity with new signing key and counters.
- [ ] Inspect outgoing DTOs for secrets.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-52-recovery.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.
