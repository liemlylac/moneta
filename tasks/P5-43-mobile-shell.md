---
id: P5-43
title: Scaffold the Expo developer app
phase: 5
status: blocked
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-01]
allowed_paths:
  - pnpm-lock.yaml
  - apps/mobile/package.json
  - apps/mobile/tsconfig.json
  - apps/mobile/vitest.config.ts
  - apps/mobile/app.json
  - apps/mobile/src/index.ts
  - apps/mobile/src/App.tsx
  - apps/mobile/src/routes.ts
  - apps/mobile/README.md
  - apps/mobile/test/mobile-shell.test.ts
  - apps/mobile/test/e2e/mobile-shell.test.ts
allow_protected: []
verify:
  - test -s apps/mobile/test/mobile-shell.test.ts && test -s apps/mobile/test/e2e/mobile-shell.test.ts
  - pnpm install --offline --frozen-lockfile
  - pnpm -F @moneta/mobile exec vitest run test/mobile-shell.test.ts test/e2e/mobile-shell.test.ts --passWithNoTests=false
  - pnpm -F @moneta/mobile bundle
  - pnpm -F @moneta/mobile typecheck
max_diff_lines: 480
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Scaffold the Expo developer app.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5 and Phase 5′
- `docs/architecture.md` § Components and Decision index
- `docs/crypto-spec.md` § Keys at rest on the client and Device key store
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-01` before starting.

## Requirements

1. Create private @moneta/mobile with Expo, React Native, compatible React, strict TSX, registerRootComponent, app config and scripts dev, test, typecheck and bundle.
2. Provide a `__DEV__`-only screen registry matching the roadmap screen names and a blank production entry.
3. Inject the software store only in dev.
4. Use Metro offline export for simulator targets.
5. Keep credentials, deployment identifiers and native hardware integrations out.
6. Verify a dev-only root screen renders with no native key modules.
7. Use the bundle script for offline Expo export into ignored dist. Declare op-sqlite and enable SQLCipher in this setup. P5-44 owns opening the DB.
8. Use staged GitHub sources to compare at least two relevant implementations, architecture, MIT compatibility and trade-offs in the Log before implementation. Have the orchestrator stage missing material before release.
9. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
10. Before release, have the Planner record the last merged lockfile writer in depends_on. Acquire exclusive lockfile ownership as described in tasks/QUESTIONS.md. Do not edit dependency metadata for other workspaces.
11. Include the Expo configuration for resolving workspace TypeScript sources and a React Native test shim for Vitest. Verify the installed crypto entry point loads under Metro and uses a platform CSPRNG through the approved package. No weak randomness fallback.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`, `expo`, `react`, `react-native`, `@op-engineering/op-sqlite`. Tooling uses `typescript`, `vitest`, `@types/node`, `@types/react`, `react-test-renderer`, `@types/react-test-renderer`. Use `workspace:*` for local packages, match existing locked versions and regenerate with `pnpm install --offline --no-frozen-lockfile`.

## Acceptance criteria

- [ ] Render route selection and disabled mode in a software harness.
- [ ] Export Android and iOS bundles without credentials, inspect production for dev sentinels and verify strict typecheck.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-43-mobile-shell.md` passes.

## Out of scope

- Physical devices, hardware keys, production credentials and styled UI.
- No changes to existing tests, specs or frozen vectors.

## Open questions

P5-43 needs a matched offline Expo SDK, React Native, renderer and op-sqlite set, including platform build inputs and upstream comparison notes. Release after the software bundle and emulator toolchain are staged. No physical-device prerequisite.

## Log

### 2026-12-22 — Moneta — Planner

Serialize lockfile updates with other workspace setup tickets, including P2b, P3 and P4. Regenerate offline on the merged base. Stop and report any cache miss.

### 2026-12-23 — Claude — Orchestrator

Dependencies are done. The remaining block is only the package download: the orchestrator has network, so it compares and installs the packages in the ticket worktree, then sets the ticket to `todo`. No human answer is needed.
