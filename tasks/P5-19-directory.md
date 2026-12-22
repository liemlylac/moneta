---
id: P5-19
title: Retain trusted directory evidence and block unsafe sealing
phase: 5
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-01, P5-08, P5-12]
allowed_paths:
  - packages/sync-core/src/sync/directory.ts
  - packages/sync-core/test/directory.test.ts
  - packages/sync-core/test/e2e/directory.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/directory.test.ts && test -s packages/sync-core/test/e2e/directory.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/directory.test.ts test/e2e/directory.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Retain trusted directory evidence and block unsafe sealing.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/crypto-spec.md` § Device certificate and Device revocation
- `docs/identity-and-auth.md` § Identity and Contacts
- `docs/crypto-spec.md` § Handle claims and pinning
- `docs/client-verification.md` § Warning catalogue
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-01`, `P5-08`, `P5-12` before starting.

## Requirements

1. Implement mergeDirectory for typed signed objects, held pins, own devices, revocations and rotations.
2. Use verifyObject, checkPin, evaluateUmkRotations, buildRevocationIndex and signed UEK bindings.
3. Key by userId plus serverName, preserve historical author evidence and never drop a held revocation.
4. Derive a sealable recipient only when all checks pass.
5. Return W1, W1b, W2, W8 and W11 as applicable.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Round-trip valid rotation to pinned, conflicting unsigned change, omitted revocation, new own device, wrong server and mismatched UEK.
- [ ] W2 blocks sealing until a matching answer arrives.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-19-directory.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.
