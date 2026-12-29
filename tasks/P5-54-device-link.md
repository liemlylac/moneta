---
id: P5-54
title: Link two software devices over the encrypted inbox
phase: 5′
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-08, P5-46, P5-52, P2b-12, P1b-38]
allowed_paths:
  - packages/sync-core/src/client/device-link.ts
  - packages/sync-core/test/device-link.test.ts
  - packages/sync-core/test/e2e/device-link.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/device-link.test.ts && test -s packages/sync-core/test/e2e/device-link.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/device-link.test.ts test/e2e/device-link.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by: codex
branch: task/P5-54-device-link
attempts: 0
---

## Goal

Link two software devices over the encrypted inbox.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/crypto-spec.md` § Recovery, Device link and Recovery-key escrow
- `docs/client-api.md` § Keys and Devices
- `docs/identity-and-auth.md` § DPoP and Devices
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-08`, `P5-46`, `P5-52`, `P2b-12` before starting.

## Requirements

1. Use createLinkOffer, QR encode and decode, acceptLinkQr, completeLinkOffer and the directional LinkChannel through the approved to-device inbox.
2. Simulate scanning in memory.
3. Check the peer identity, transcript and user confirmation, enforce device cap and bind the new certificate to its DPoP key.
4. Acknowledge every listed message once processed or rejected (client-api § To-device inbox); only a verified one advances the link.
5. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Two fresh stores share the intended owner keys but distinct device keys.
- [ ] Swapped server, replayed message, corrupt relay, canceled confirmation and sixth device fail without certification.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-54-device-link.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.
