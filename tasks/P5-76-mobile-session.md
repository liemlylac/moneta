---
id: P5-76
title: Connect the Expo skeleton to software client actions
phase: 5′
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-44, P5-58, P5-73, P5-80]
allowed_paths:
  - apps/mobile/src/mobile-session.tsx
  - apps/mobile/src/App.tsx
  - apps/mobile/test/mobile-session.test.ts
  - apps/mobile/test/e2e/mobile-session.test.ts
allow_protected: []
verify:
  - test -s apps/mobile/test/mobile-session.test.ts && test -s apps/mobile/test/e2e/mobile-session.test.ts
  - pnpm -F @moneta/mobile exec vitest run test/mobile-session.test.ts test/e2e/mobile-session.test.ts --passWithNoTests=false
  - pnpm -F @moneta/mobile bundle
  - pnpm -F @moneta/mobile typecheck
max_diff_lines: 400
roadmap:
  - Skeleton mobile screens (unstyled, behind a dev flag), server entry, register/login, SSO, recovery key + escrow password, QR device link, SAS, wallet list, add transaction, invite, devices/revoke
claimed_by:
branch:
attempts: 0
---

## Goal

Connect the Expo skeleton to software client actions.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/sync-protocol.md` § Client storage
- `docs/crypto-spec.md` § Keys at rest on the client and Device key store
- `docs/identity-and-auth.md` § Login and After login
- `docs/crypto-spec.md` § Recovery, Device link and Recovery-key escrow
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-44`, `P5-58`, `P5-73`, `P5-80` before starting.

## Requirements

1. Bind the development screens to createClientSession with software keys, encrypted storage and injectable test providers.
2. Route real actions through the same verification, history and warning checks as CLI.
3. Use a simulated QR exchange and software IdP and escrow fixtures with synthetic accounts.
4. Keep all fixtures and dev flows gated out of production.
5. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
6. Tick only the listed ROADMAP item once all its software criteria pass. Leave other boxes unchanged.
7. Use both session warning events and actual verified view changes. A button press or successful HTTP status alone cannot mark a wallet, record or link as verified.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`, `expo`, `react`, `react-native`, `@op-engineering/op-sqlite`. Tooling uses `typescript`, `vitest`, `@types/node`, `@types/react`, `react-test-renderer`, `@types/react-test-renderer`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] A simulator or software renderer walks the complete Phase 5′ screen list including a declined SAS and denied revoke, first sync and restricted invitation.
- [ ] Verify fresh-device recovery after key loss and production disablement.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-76-mobile-session.md` passes.

## Out of scope

- Physical devices, hardware keys, production credentials and styled UI.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Owns the listed ROADMAP completion check after the component tickets land.
