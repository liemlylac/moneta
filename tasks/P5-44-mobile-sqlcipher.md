---
id: P5-44
title: Open encrypted Expo storage with a software key provider
phase: 5
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-38, P5-43]
allowed_paths:
  - apps/mobile/src/mobile-sqlcipher.ts
  - apps/mobile/src/emulator-probe.ts
  - apps/mobile/test/mobile-sqlcipher.test.ts
  - apps/mobile/test/e2e/mobile-sqlcipher.test.ts
allow_protected: []
verify:
  - test -s apps/mobile/test/mobile-sqlcipher.test.ts && test -s apps/mobile/test/e2e/mobile-sqlcipher.test.ts
  - pnpm -F @moneta/mobile exec vitest run test/mobile-sqlcipher.test.ts test/e2e/mobile-sqlcipher.test.ts --passWithNoTests=false
  - pnpm -F @moneta/mobile typecheck
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Open encrypted Expo storage with a software key provider.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5 and Phase 5′
- `docs/sync-protocol.md` § Client storage
- `docs/crypto-spec.md` § Keys at rest on the client and Device key store
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-38`, `P5-43` before starting.

## Requirements

1. Implement the op-sqlite executor with SQLCipher enabled.
2. Generate a DB key through @moneta/crypto and wrap with an injected DeviceKeyStore.
3. Exercise software mode in an emulator development build.
4. Require an active cipher before migrations, protect sidecars, never fall back to plaintext.
5. Losing the memory provider requires a fresh device and explicit recovery.
6. Include a repeatable software development-build probe for real disk encryption in addition to driver contract tests. Record the emulator command and result in the Log.
7. Use staged GitHub sources to compare at least two relevant implementations, architecture, MIT compatibility and trade-offs in the Log before implementation. Have the orchestrator stage missing material before release.
8. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
9. Run the P5-86 conformance suite on the SQLite `TrustStore` of P5-36 inside the encrypted database.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`, `expo`, `react`, `react-native`, `@op-engineering/op-sqlite`. Tooling uses `typescript`, `vitest`, `@types/node`, `@types/react`, `react-test-renderer`, `@types/react-test-renderer`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Run storage conformance, reopen with the same software provider, reject a wrong wrap and missing cipher.
- [ ] Verify a software emulator smoke test and an unreadable on-disk file.
- [ ] No physical device needed.
- [ ] Trust entries survive reopen and are unreadable in the raw file.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-44-mobile-sqlcipher.md` passes.

## Out of scope

- Physical devices, hardware keys, production credentials and styled UI.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.

### 2026-12-22 — Claude — Planner (review round 1)

Finding 3: mobile adapter.

### 2026-12-27 — Claude Opus 5.6 — Orchestrator

P5-43 installs no random number source. Before release, decide it (`tasks/QUESTIONS.md` § Open), install the package and add the
files it needs to `allowed_paths`.
