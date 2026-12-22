---
id: P5-68
title: Drive three accounts through the shared client API
phase: 5′
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-58, P5-59]
allowed_paths:
  - apps/cli/src/main.ts
  - apps/cli/src/slice-script.ts
  - apps/cli/test/slice-script.test.ts
  - apps/cli/test/e2e/slice-script.test.ts
allow_protected: []
verify:
  - test -s apps/cli/test/slice-script.test.ts && test -s apps/cli/test/e2e/slice-script.test.ts
  - pnpm -F @moneta/cli exec vitest run test/slice-script.test.ts test/e2e/slice-script.test.ts --passWithNoTests=false
  - pnpm -F @moneta/cli build
  - pnpm -F @moneta/cli typecheck
max_diff_lines: 480
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Drive three accounts through the shared client API.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/architecture.md` § Components and Decision index
- `docs/identity-and-auth.md` § Login and After login
- `docs/crypto-spec.md` § Recovery, Device link and Recovery-key escrow
- `docs/spaces.md` § Wallet payloads and History visibility
- `docs/spaces.md` § Spaces and Chat
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-58`, `P5-59` before starting.

## Requirements

1. Bind the CLI session factory to createClientSession.
2. Script A registering by email, B via a software SSO provider and C by email, confirmed recovery and test escrow restore, QR linking, username claim, accepted contacts, wallet creation, transaction, B invite and SAS.
3. Add C with default history, edit pre-join, remove B, try a captured fixture token with the wrong software device and recover blank.
4. Inject discovery domain and dependencies.
5. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`, `vite`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Assert equal verified balances, C cannot decrypt pre-join versions, B cannot read the new epoch, replay denied and restored and linked devices agree.
- [ ] A failed assertion exits nonzero without secret output.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-68-slice-script.md` passes.

## Out of scope

- Physical devices, hardware keys, production credentials and styled UI.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.
