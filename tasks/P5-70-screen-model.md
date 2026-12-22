---
id: P5-70
title: Describe unstyled developer screens and actions
phase: 5
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-01]
allowed_paths:
  - packages/sync-core/src/presentation/screen-model.ts
  - packages/sync-core/test/screen-model.test.ts
  - packages/sync-core/test/e2e/screen-model.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/screen-model.test.ts && test -s packages/sync-core/test/e2e/screen-model.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/screen-model.test.ts test/e2e/screen-model.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-70-screen-model
attempts: 2
---

## Goal

Describe unstyled developer screens and actions.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5 and Phase 5′
- `docs/architecture.md` § Components and Decision index
- `docs/spaces.md` § Wallet payloads and History visibility
- `docs/identity-and-auth.md` § Login and After login
- `docs/identity-and-auth.md` § DPoP and Devices
- `docs/crypto-spec.md` § Recovery, Device link and Recovery-key escrow
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-01` before starting.

## Requirements

1. Define a platform-neutral developer ScreenModel with typed fields, masked secret inputs, buttons and an injected action port.
2. Cover server selection, email signup and login, Google and Apple, recovery display and confirmation, escrow, restore, QR link, username, contacts, SAS, wallets, transaction, history invite, devices and revoke.
3. Use an in-memory fixture presenter for software navigation only.
4. Explicitly clear sensitive fields on leave.
5. Use ports and internal types only.
6. Provide entry points for account creation, wallet creation, username lookup, contact acceptance, add or edit transaction in integer minor units, history choice defaulting to from-join, device revocation and member removal. Leave auth semantics to the session.
7. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
8. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Table tests reach every screen, invoke the named callback, handle cancel and failed actions, reject malformed input via Zod and find no stale secrets on navigation.
- [x] No real credentials or network.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-70-screen-model.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Readings: invite always from-join; secrets drop on submit and leave; a port finishing despite cancel is `done`.
