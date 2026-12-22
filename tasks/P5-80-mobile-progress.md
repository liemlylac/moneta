---
id: P5-80
title: Show first sync progress in Expo
phase: 5
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-38, P5-73]
allowed_paths:
  - apps/mobile/src/mobile-progress.tsx
  - apps/mobile/src/App.tsx
  - apps/mobile/test/mobile-progress.test.ts
  - apps/mobile/test/e2e/mobile-progress.test.ts
allow_protected: []
verify:
  - test -s apps/mobile/test/mobile-progress.test.ts && test -s apps/mobile/test/e2e/mobile-progress.test.ts
  - pnpm -F @moneta/mobile exec vitest run test/mobile-progress.test.ts test/e2e/mobile-progress.test.ts --passWithNoTests=false
  - pnpm -F @moneta/mobile bundle
  - pnpm -F @moneta/mobile typecheck
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Show first sync progress in Expo.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5 and Phase 5′
- `docs/sync-protocol.md` § First sync on a new device
- `docs/sync-protocol.md` § Cursor, Pull and Record entries
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-38`, `P5-73` before starting.

## Requirements

1. Add a React Native progress screen to the development registry.
2. Use the shared advanceProgress and progressText with real pull events, showing downloaded and verified separately, known totals only, chat first page and visible errors.
3. Dispose subscriptions on space change, logout and unmount.
4. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`, `expo`, `react`, `react-native`. Tooling uses `typescript`, `vitest`, `@types/node`, `@types/react`, `react-test-renderer`, `@types/react-test-renderer`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Drive rejected entries, retry, empty and complete states through the real engine and a software transport.
- [ ] A stale session cannot change a new screen.
- [ ] Run the offline Expo export.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-80-mobile-progress.md` passes.

## Out of scope

- Physical devices, hardware keys, production credentials and styled UI.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.
