---
id: P5-40
title: Persist only encrypted web state and rebuild on unlock
phase: 5
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-38, P5-39]
allowed_paths:
  - apps/web/src/browser-storage.ts
  - apps/web/src/browser-views.ts
  - apps/web/test/browser-storage.test.ts
  - apps/web/test/e2e/browser-storage.test.ts
allow_protected: []
verify:
  - test -s apps/web/test/browser-storage.test.ts && test -s apps/web/test/e2e/browser-storage.test.ts
  - pnpm -F @moneta/web exec vitest run test/browser-storage.test.ts test/e2e/browser-storage.test.ts --passWithNoTests=false
  - pnpm -F @moneta/web typecheck
max_diff_lines: 520
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Persist only encrypted web state and rebuild on unlock.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5 and Phase 5′
- `docs/sync-protocol.md` § Client storage
- `docs/crypto-spec.md` § Keys at rest on the client and Device key store
- `docs/client-verification.md` § Record pipeline
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-38`, `P5-39` before starting.

## Requirements

1. Implement a web LocalStore with IndexedDB transactions and the conformance suite.
2. Persist only encrypted mirror, signed public evidence, counters and essential sync metadata, never payloads, decrypted views, derived membership, keys or raw errors.
3. Compose WebKeyStore and PickleVault with owner binding and generateSpaceKey.
4. Start in-memory WASM views, rebuild locally and wipe all stores and session state on logout.
5. Run the same browser conformance cases using fake-indexeddb in Node and memory-only SQLite WASM.
6. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
7. Keep the IDB transaction short. Run cryptography outside and compare the captured revision when writing. Fence logout against late commits and fail closed on storage errors.
8. Implement `TrustStore` (P5-86) in IndexedDB. Verification evidence stays the encrypted record copy (INVARIANT #17). Web logout calls `wipe()`, server pins included (`sync-protocol.md` § Client storage); a resync removes nothing.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`, `@moneta/keystore-web`, `@sqlite.org/sqlite-wasm`. Tooling uses `typescript`, `vitest`, `@types/node`, `vite`, `fake-indexeddb`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Test reload with network disabled, IDB race and abort, wrong owner, missing keys and failed open.
- [ ] Inspect durable object stores for plaintext and raw secrets.
- [ ] A second session rebuilds tx, logout leaves nothing.
- [ ] The P5-86 conformance suite passes; pins and revocations survive reload and resync, are gone after logout, and no store holds a decrypted payload.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-40-browser-storage.md` passes.

## Out of scope

- Physical devices, hardware keys, production credentials and styled UI.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.

### 2026-12-22 — Claude — Planner (review round 1)

Finding 3: web adapter.

### 2026-12-22 — Claude — Planner (review round 2)

Finding 4: the web follows the spec's "logout wipes everything".
