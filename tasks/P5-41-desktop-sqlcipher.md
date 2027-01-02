---
id: P5-41
title: Verify an encrypted desktop database in software
phase: 5
status: blocked
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-38]
allowed_paths:
  - pnpm-lock.yaml
  - packages/storage-desktop/package.json
  - packages/storage-desktop/tsconfig.json
  - packages/storage-desktop/vitest.config.ts
  - packages/storage-desktop/src/index.ts
  - packages/storage-desktop/src/driver.ts
  - packages/storage-desktop/test/desktop-sqlcipher.test.ts
  - packages/storage-desktop/test/e2e/desktop-sqlcipher.test.ts
allow_protected: []
verify:
  - test -s packages/storage-desktop/test/desktop-sqlcipher.test.ts && test -s packages/storage-desktop/test/e2e/desktop-sqlcipher.test.ts
  - pnpm install --offline --frozen-lockfile
  - pnpm -F @moneta/storage-desktop exec vitest run test/desktop-sqlcipher.test.ts test/e2e/desktop-sqlcipher.test.ts --passWithNoTests=false
  - pnpm -F @moneta/storage-desktop typecheck
max_diff_lines: 480
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Verify an encrypted desktop database in software.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § Client storage
- `docs/crypto-spec.md` § Keys at rest on the client and Device key store
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-38` before starting.

## Requirements

1. Add a Node desktop adapter in a dedicated workspace, using a preloaded SQLCipher-capable driver and the shared SQLite executor.
2. Inject a software key provider through DeviceKeyStore for tests, use generateSpaceKey and wrapped database keys.
3. Require encryption before schema access and reject unavailable cipher or bad key.
4. Keep desktop UI and OS keychain deferred.
5. Create private @moneta/storage-desktop with a single src/index.ts, strict base config, typecheck and test scripts. Test with generated fixture data only.
6. Use staged GitHub sources to compare at least two relevant implementations, architecture, MIT compatibility and trade-offs in the Log before implementation. Have the orchestrator stage missing material before release.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
8. Before release, have the Planner record the last merged lockfile writer in depends_on. Acquire exclusive lockfile ownership as described in tasks/QUESTIONS.md. Do not edit dependency metadata for other workspaces.
9. Run the P5-86 conformance suite on the SQLite `TrustStore` of P5-36 inside the encrypted database.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`, `better-sqlite3-multiple-ciphers`. Tooling uses `typescript`, `vitest`, `@types/node`, `@types/better-sqlite3`. Use `workspace:*` for local packages, match existing locked versions and regenerate with `pnpm install --offline --no-frozen-lockfile`.

## Acceptance criteria

- [ ] Run the storage suite on disk with fixture keys.
- [ ] Reopen with the right key, reject wrong and absent keys, verify cipher availability and show ordinary SQLite cannot read the file.
- [ ] No secrets in errors or sidecars.
- [ ] Trust entries survive reopen and are unreadable in the raw file.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-41-desktop-sqlcipher.md` passes.

## Out of scope

- Physical devices, hardware keys, production credentials and styled UI.
- No changes to existing tests, specs or frozen vectors.

## Open questions

P5-41 needs an offline SQLCipher-capable Node build, including native artifacts and license comparison. Verify the selected build supports SQLCipher interoperability before release. An ordinary SQLite driver is insufficient.

## Log

### 2026-12-22 — Moneta — Planner

Serialize lockfile updates with other workspace setup tickets, including P2b, P3 and P4. Regenerate offline on the merged base. Stop and report any cache miss.

### 2026-12-22 — Claude — Planner (review round 1)

Finding 3: desktop adapter. Ticket stays blocked for its earlier reason.

### 2027-01-02 — Claude Sonnet 5.6 — Orchestrator

The human confirmed SQLCipher with the key in the OS keychain (not the web store in IndexedDB). For the later IPC work: the
renderer calls a fixed list of validated commands and never sends SQL; the database key never reaches the renderer; on Linux
without a keychain service, refuse or warn. Fetching the SQLCipher package still needs the human.
