---
id: P5-58
title: Compose shared actions for the three software clients
phase: 5′
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on:
  - P5-49
  - P5-50
  - P5-51
  - P5-53
  - P5-54
  - P5-56
  - P5-57
  - P5-78
  - P5-82
  - P5-84
  - P5-81
  - P5-88
  - P5-94
  - P5-96
  - P5-100
allowed_paths:
  - packages/sync-core/src/index.ts
  - packages/sync-core/src/client/client-session.ts
  - packages/sync-core/test/client-session.test.ts
  - packages/sync-core/test/e2e/client-session.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/client-session.test.ts && test -s packages/sync-core/test/e2e/client-session.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/client-session.test.ts test/e2e/client-session.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 520
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Compose shared actions for the three software clients.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/architecture.md` § Components and Decision index
- `docs/identity-and-auth.md` § DPoP and Devices
- `docs/identity-and-auth.md` § Login and After login
- `docs/crypto-spec.md` § Keyring and epochs, Replay and Concurrent transitions
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-49`, `P5-50`, `P5-51`, `P5-53`, `P5-54`, `P5-56`, `P5-57`, `P5-78` before starting.

## Requirements

1. Publish createClientSession and typed command and view ports through sync-core/src/index.ts.
2. Connect transport, identity, personal space genesis, verified pins, linked spaces and lifecycle to the same engine.
3. Bind all writer gates, checkpoint and recovery callbacks.
4. Inject stores, provider and clock.
5. Keep transient session data separate from presentation and invalidate old requests on logout.
6. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
8. Keep software issuer and escrow fixtures injected by the test harness. Fail visibly if a required provider is unavailable. Never enroll a synthetic provider for a real account.
9. Run the P5-84 obligations after each sync and call its `prepareWrite` before sealing any content record.
10. Compose chat mirroring: pass P5-84 a `beforeEnqueue(obligation, batch)` that records the P5-82 mirror intent, named by the batch's `membership` record, for every wallet removal, leave-driven ones included; run `retryMirrors` after each sync; emit `chatLinkWarnings` (P5-81) as W24 events.
11. Logout calls `wipeUser()` on mobile, desktop and CLI and `wipe()` on web; "forget this server" calls `forgetServer`.
12. Provision the zero counter P5-29 requires (`devSeq` 0, 32 zero bytes) for this device and a space only on local evidence
    that this device never signed there: the device was registered by this same local store, which has existed without a
    wipe or restore since, and the store has never held a counter for that space. Server history is never evidence. In any
    other case register a new device.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Drive discovery through first verified pull and offline edit via public API, including interrupted signup, device switch, revocation and logout.
- [ ] Cross-owner state cannot leak.
- [ ] Consumers need no deep imports.
- [ ] A content write made after a leave was pulled, while online, is sealed under the new epoch.
- [ ] Through the session API: a member leaves a wallet and after sync both spaces are under new epochs without them.
- [ ] Through the session API: kill between the wallet and chat transitions of a leave-driven removal, restart, sync: the chat removal is applied once. When the chat keeps the user, a W24 event is visible.
- [ ] A lost counter, or a wiped or restored store, never leads to a write with the old `device_id`.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-58-client-session.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.

### 2026-12-22 — Claude — Planner (review round 1)

Finding 2: the session drives pending rotations.

### 2026-12-22 — Claude — Planner (review round 2)

Finding 3 and finding 4: the session composes obligations, mirroring and W24.

### 2026-12-22 — Claude Opus 5.6 — Planner (plan review round 4)

Edge case from the approving review written into the requirement.

### 2026-12-29 — Claude Opus 5.6 — Orchestrator (duties recorded by the reviews of 2026-12-29)

- P5-54, P5-55: `onOther` and `handoff` store the inbox item durably before they resolve; it is acknowledged right after.
- P5-28: one `pullLoop` per space at a time and pulls of one account in sequence, personal space first; keep the returned chat `before`.
- P5-96: use the SQLite certificate store.
- P5-53: setup on an account whose cloud value exists sends `keepPairId`.
- P1b-47: a check of an activated device or an ephemeral sender uses `verifyLiveDeviceCert`.
