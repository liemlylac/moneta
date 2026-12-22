---
id: P5-45
title: Check encrypted restart, resync and queued writes together
phase: 5
status: todo
size: L
risk: high
tier: A
human_review: required
depends_on: [P5-25, P5-27, P5-40, P5-41, P5-44, P5-78]
allowed_paths:
  - apps/web/test/e2e/storage-roundtrip.test.ts
  - apps/mobile/test/e2e/storage-roundtrip.test.ts
  - packages/storage-desktop/test/e2e/storage-roundtrip.test.ts
allow_protected: []
verify:
  - test -s apps/web/test/e2e/storage-roundtrip.test.ts && test -s apps/mobile/test/e2e/storage-roundtrip.test.ts && test -s packages/storage-desktop/test/e2e/storage-roundtrip.test.ts
  - pnpm -F @moneta/web exec vitest run test/e2e/storage-roundtrip.test.ts --passWithNoTests=false
  - pnpm -F @moneta/mobile exec vitest run test/e2e/storage-roundtrip.test.ts --passWithNoTests=false
  - pnpm -F @moneta/storage-desktop exec vitest run test/e2e/storage-roundtrip.test.ts --passWithNoTests=false
max_diff_lines: 470
roadmap:
  - Encrypted local DB on mobile/desktop, web keeps tx in memory only and rebuilds it from records_enc at session start (D13), rebuildDerived, offline queue, tombstone purge
claimed_by:
branch:
attempts: 0
---

## Goal

Check encrypted restart, resync and queued writes together.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § Client storage
- `docs/sync-protocol.md` § The offline queue and Errors
- `docs/crypto-spec.md` § Integrity against a withholding server
- `docs/sync-protocol.md` § Conflicts and Deletion
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-25`, `P5-27`, `P5-40`, `P5-41`, `P5-44`, `P5-78` before starting.

## Requirements

1. Add a shared restart scenario using the exported storage contracts and exercise it in new adapter suites.
2. Across offline edit, restart, epoch change, retry, tombstone horizon and full resync, compare verified state with a clean rebuild.
3. Include a web reload without downloading records.
4. Do not alter driver implementations or enable hardware.
5. Use the adapter-local test harness in each workspace. For op-sqlite pair a deterministic Node driver contract test with the P5-44 software emulator probe. Do not import native modules into Node.
6. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
7. Tick only the listed ROADMAP item once all its software criteria pass. Leave other boxes unchanged.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core` and `zod`, plus the local adapter dependencies. Web uses `@moneta/keystore-web`, `@sqlite.org/sqlite-wasm` and `fake-indexeddb`. Mobile uses `expo` and `@op-engineering/op-sqlite`. Desktop uses `better-sqlite3-multiple-ciphers`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] The three adapters preserve the signed queue, prevent rollback and converge after rekey.
- [ ] Web durability inspection excludes decrypted data.
- [ ] Interrupted purge and wrong-key reopen fail safely.
- [ ] In each adapter a restart plus full resync keeps pins and held revocations, so a swapped UMK still gives W1b and an omitted revocation W2; logout removes them.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add independent end-to-end cases to each named app or adapter. Run the same scenario through the real adapters using only synthetic data.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-45-storage-roundtrip.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Owns the listed ROADMAP completion check after the component tickets land.

### 2026-12-22 — Claude — Planner (review round 1)

Finding 3: restart scenario covers the trust store.
