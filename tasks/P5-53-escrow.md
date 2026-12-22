---
id: P5-53
title: Complete registration and restore through a software escrow fixture
phase: 5′
status: blocked
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-50, P5-52, P2b-12]
allowed_paths:
  - packages/sync-core/src/client/escrow.ts
  - packages/sync-core/test/escrow.test.ts
  - packages/sync-core/test/e2e/escrow.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/escrow.test.ts && test -s packages/sync-core/test/e2e/escrow.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/escrow.test.ts test/e2e/escrow.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Complete registration and restore through a software escrow fixture.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/crypto-spec.md` § Recovery, Device link and Recovery-key escrow
- `docs/identity-and-auth.md` § Login and After login
- `docs/client-api.md` § Keys and Devices
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-50`, `P5-52`, `P2b-12` before starting.

## Requirements

1. Use separate escrow OPAQUE identity, checkEscrowPassword, createEscrow, the approved sealed-pepper exchange and restoreEscrow.
2. Allow only a test-only memory stand-in for the E2EE platform store holding the wrapped record.
3. Confirm recovery first, set escrow by default and then publish signed UMK and UEK material, device cert and backup.
4. No durable cloud substitute.
5. Abort before persisting anything if a real user tries the test-only escrow fixture.
6. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
7. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
8. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Show restore with correct password on a second simulated device, distinct login and escrow credentials, wrong password, owner mismatch, lockout, forged sealed pepper and interrupted upload.
- [ ] No paper key needed on restore.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-53-escrow.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

P5-53 needs the P2b-05a Q2 sealed-pepper crypto follow-up and approved vector handling under invariant 8. Add its actual ID to depends_on before release. Never substitute plaintext transport or modify frozen vectors here.

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.
