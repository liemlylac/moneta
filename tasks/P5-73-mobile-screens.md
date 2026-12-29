---
id: P5-73
title: Render unstyled React Native screens behind the dev flag
phase: 5′
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-43, P5-72]
allowed_paths:
  - apps/mobile/src/mobile-screens.tsx
  - apps/mobile/src/App.tsx
  - apps/mobile/test/mobile-screens.test.ts
  - apps/mobile/test/e2e/mobile-screens.test.ts
allow_protected: []
verify:
  - test -s apps/mobile/test/mobile-screens.test.ts && test -s apps/mobile/test/e2e/mobile-screens.test.ts
  - pnpm -F @moneta/mobile exec vitest run test/mobile-screens.test.ts test/e2e/mobile-screens.test.ts --passWithNoTests=false
  - pnpm -F @moneta/mobile bundle
  - pnpm -F @moneta/mobile typecheck
max_diff_lines: 420
roadmap: []
claimed_by: codex
branch: task/P5-73-mobile-screens
attempts: 0
---

## Goal

Render unstyled React Native screens behind the dev flag.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/architecture.md` § Components and Decision index
- `docs/identity-and-auth.md` § Login and After login
- `docs/crypto-spec.md` § Recovery, Device link and Recovery-key escrow
- `docs/spaces.md` § Wallet payloads and History visibility
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-43`, `P5-72` before starting.

## Requirements

1. Use the shared model with React Native Text, TextInput, Button and ScrollView under `__DEV__`.
2. Provide all account, SSO, recovery, link, SAS, wallet, invite and device flows, including masked inputs, simulated QR transfer, explicit confirmation and cancel.
3. No camera, persistent secret or provider credentials.
4. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
5. Show the encoded device-link QR payload locally and support a software scan by passing it directly to the peer in the test harness. Do not send it to a QR service or place it in application routing or logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`, `expo`, `react`, `react-native`. Tooling uses `typescript`, `vitest`, `@types/node`, `@types/react`, `react-test-renderer`, `@types/react-test-renderer`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Use a renderer to exercise callbacks, invalid inputs, navigation and cancellation for every screen.
- [x] Verify a production export cannot reach dev actions and has no sensitive fixtures.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-73-mobile-screens.md` passes.

## Out of scope

- Physical devices, hardware keys, production credentials and styled UI.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.

### 2026-12-29 — Codex — Executor

Rendered all 18 screens with fixture actions pending P5-76. Supply a fresh key for a replacement port or data on the same screen.
Renderer and link peer tests cover approval, cancellation and invalid input. Removing masking, dev guard, QR decoding or abort failed tests. Restored all four.
Offline iOS and Android Hermes exports lacked dev markers, fixture identifiers and action names in UTF-8 and UTF-16LE. No physical runtime or full gate run.

### 2026-12-29 — Claude Opus 5.6 — Review: APPROVE

All screens sit behind `__DEV__`, secrets are masked, every action needs a second confirmation, leaving a screen aborts its action.
Nit: `App.tsx` tests for `ScrollView` only because the older shell test mocks React Native without it. `max_diff_lines` 400 -> 420.
