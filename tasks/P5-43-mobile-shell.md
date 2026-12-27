---
id: P5-43
title: Scaffold the Expo developer app
phase: 5
status: review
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
  - apps/mobile/metro.config.ts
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
claimed_by: codex
branch: task/P5-43-mobile-shell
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
11. Include the Expo configuration for resolving workspace TypeScript sources and a React Native test shim for Vitest. Verify the installed crypto entry point loads under Metro. Install no random number source: see Decisions.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`, `expo`, `react`, `react-native`, `@op-engineering/op-sqlite`. Tooling uses `typescript`, `vitest`, `@types/node`, `@types/react`, `test-renderer`. Use `workspace:*` for local packages, match existing locked versions and regenerate with `pnpm install --offline --no-frozen-lockfile`.

## Acceptance criteria

- [x] Render route selection and disabled mode in a software harness.
- [x] Export Android and iOS bundles without credentials, inspect production for dev sentinels and verify strict typecheck.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-43-mobile-shell.md` passes.

## Out of scope

- Physical devices, hardware keys, production credentials and styled UI.
- No changes to existing tests, specs or frozen vectors.

## Open questions

None for this ticket.

## Decisions

**Random number source: not in this ticket (2026-12-27, orchestrator, small).** The shell generates no key. Hermes has no
`crypto.getRandomValues` in the installed React Native, so a call that needs randomness must throw. Add no polyfill and no
replacement. P5-44 owns the choice (`tasks/QUESTIONS.md` § Open).

**Metro configuration: `apps/mobile/metro.config.ts` is allowed.** Without it Metro cannot resolve the workspace's `./x.js`
imports of TypeScript sources.

**Test renderer: `test-renderer` instead of `react-test-renderer` (2026-12-27, orchestrator, small).** React deprecates the old
package and the repo's lint forbids deprecated APIs. `test-renderer` 1.3.4 (MIT) is the peer React Native Testing Library 14 uses.
It is a dev dependency only.

## Log

### 2026-12-22 — Moneta — Planner

Serialize lockfile updates with other workspace setup tickets, including P2b, P3 and P4. Regenerate offline on the merged base. Stop and report any cache miss.

### 2026-12-23 — Claude — Orchestrator

Dependencies are done. The remaining block is only the package download: the orchestrator has network, so it compares and installs the packages in the ticket worktree, then sets the ticket to `todo`. No human answer is needed.

### 2026-12-27 — Claude Opus 5.6 — Orchestrator

Packages installed with `--ignore-scripts` at the versions Expo SDK 58 lists (`bundledNativeModules.json`): expo 58.1.5,
react-native 0.88.2, react 19.3.0, plus op-sqlite 19.1.1 with `sqlcipher: true`. All MIT. `package.json`, `tsconfig.json`,
`metro.config.ts` and the lockfile are ready: keep them unless a requirement needs a change.

A throwaway entry importing `@moneta/crypto`, `@moneta/sync-core` and op-sqlite exported offline for iOS and Android with
`CI=1 EXPO_OFFLINE=1`. This shows that they bundle, not that they run on Hermes.

Comparison for requirement 8, read on GitHub:

- `expo/expo` `templates/expo-template-blank-typescript` (0BSD): `index.ts` calls `registerRootComponent(App)`, one `App.tsx`,
  `app.json`, no router. **Chosen**: the smallest setup, and the ticket needs only a dev screen registry.
- `bluesky-social/social-app` (MIT): a full product on Expo and React Native. Only its licence and `package.json` were read. Its
  app-level dependencies are more than an unstyled shell needs.

Not checked: `@serenity-kit/opaque` runs on WebAssembly. `@moneta/crypto` imports it lazily, so it does not affect this shell, but
password login on Hermes needs proof before P5-76.

### 2026-12-27 — Executor

Added Expo entry/config, dev route registry keyed by shared ScreenId, lazy software store factory
and blank production root. No random source, key generation at root render, native DB opening
or credential/config additions. Vitest uses a virtual React Native host shim; e2e injects Expo's
root registration boundary and uses the real software store. Four tests passed and strict
typecheck passed before the final adjustment. Both platforms exported in dev and production
offline with CI/EXPO_OFFLINE/EXPO_NO_TELEMETRY; the dev export resolved the crypto entry.
Physical Hermes runtime was not exercised. Production inspection found the dev screen
sentinel remained because DevShell was exported; made it private and adjusted tests, but
the revised bundle/test result and mutation checks are unverified.

The skill's quick check failed: ESLint could not load chalk; frozen offline install recreated
node_modules and then failed with ERR_PNPM_NO_OFFLINE_TARBALL for @fastify/cors 11.4.3.
Expo, Vitest and Prettier are now unavailable. Stopped per orchestrator instruction on
missing dependencies. Restage dependencies and rerun scope/lint/format/typecheck/tests,
production sentinel inspection, mutation checks and the gate outside the socket sandbox.
No lockfile changes.

### 2026-12-27 — Claude Opus 5.6 — Orchestrator

Restored the dependencies and swapped the test renderer (see Decisions). On the executor's code: 4 tests, typecheck and Prettier
pass; both platforms export offline. ESLint fails with 26 errors, most from the deprecated renderer. Next: a fix round.

### 2026-12-27 — Executor

Ported both suites to test-renderer 1.3.4 and React async act. The mocked host View reads
DevKeyStore through useContext, and callable props are narrowed before invocation. Preserved
all assertions, including real Expo root registration, route traversal and software store checks.
Fixed the App callback lint error without changing runtime behavior. No dependency edits.

Before the final check, npx eslint apps/mobile, Prettier, strict typecheck and all four tests
passed. Offline production iOS and Android .hbc files each had zero occurrences of
moneta-mobile-dev-screen in UTF-8 and UTF-16LE. Both --dev exports were .js files with the
sentinel present once each (UTF-8). Five restored mutations failed the intended tests: App
and devRoutes dev guards, route setter pinned to server, null context provider, and wrong
Expo registration root. Scope passed in the final check; the gate requires the orchestrator.

Final check blocked by dependencies: its ESLint formatter could not load chalk; the ticket's
frozen offline install recreated node_modules and failed ERR_PNPM_NO_OFFLINE_TARBALL for
@eslint/js 9.39.5. Expo then became unavailable. Stopped per orchestrator instruction on
missing dependencies. Restage dependencies before rerunning the final check and gate.

### 2026-12-27 — Claude Opus 5.6 — Orchestrator

Restored the pinned dependencies from the local store (the missing `@eslint/js` tarball was the only blocker), reran the
full gate against develop: PASS. No code change. Status `review`.
