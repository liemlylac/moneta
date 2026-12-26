---
id: P5-71
title: Render the unstyled browser developer screens
phase: 5
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-42, P5-72]
allowed_paths:
  - apps/web/src/web-screens.ts
  - apps/web/src/main.ts
  - apps/web/test/web-screens.test.ts
  - apps/web/test/e2e/web-screens.test.ts
allow_protected: []
verify:
  - test -s apps/web/test/web-screens.test.ts && test -s apps/web/test/e2e/web-screens.test.ts
  - pnpm -F @moneta/web exec vitest run test/web-screens.test.ts test/e2e/web-screens.test.ts --passWithNoTests=false
  - pnpm -F @moneta/web build
  - pnpm -F @moneta/web typecheck
max_diff_lines: 400
roadmap: []
claimed_by: codex
branch: task/P5-71-web-screens
attempts: 0
---

## Goal

Render the unstyled browser developer screens.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5 and Phase 5′
- `docs/architecture.md` § Components and Decision index
- `docs/identity-and-auth.md` § Login and After login
- `docs/crypto-spec.md` § Recovery, Device link and Recovery-key escrow
- `docs/spaces.md` § Wallet payloads and History visibility
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-42`, `P5-72` before starting.

## Requirements

1. Mount the shared model in the Vite development shell using DOM nodes, textContent, labels and native controls.
2. Include every screen, recovery and SAS confirmation, a local simulated QR handoff and both revoke actions with confirmation.
3. Show the software security limitation.
4. Keep data out of URL, browser storage and diagnostics.
5. Use an injected DOM port with a lightweight fake in Vitest and exercise real controls in a local browser. No additional DOM package.
6. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
7. Show the encoded device-link QR payload locally and support a software scan by passing it directly to the peer in the test harness. Do not send it to a QR service or place it in application routing or logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`, `vite`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Exercise route and form submission in a DOM harness, including hostile text, masked inputs, canceled link, cleared fields and production disablement.
- [ ] Run a static build.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-71-web-screens.md` passes.

## Out of scope

- Physical devices, hardware keys, production credentials and styled UI.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.
