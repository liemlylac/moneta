---
id: P5-75
title: Connect the static web client to verified session actions
phase: 5′
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-40, P5-58, P5-71, P5-74]
allowed_paths:
  - apps/web/src/web-session.ts
  - apps/web/src/main.ts
  - apps/web/test/web-session.test.ts
  - apps/web/test/e2e/web-session.test.ts
allow_protected: []
verify:
  - test -s apps/web/test/web-session.test.ts && test -s apps/web/test/e2e/web-session.test.ts
  - pnpm -F @moneta/web exec vitest run test/web-session.test.ts test/e2e/web-session.test.ts --passWithNoTests=false
  - pnpm -F @moneta/web build
  - pnpm -F @moneta/web typecheck
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Connect the static web client to verified session actions.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/sync-protocol.md` § Client storage
- `docs/crypto-spec.md` § Keys at rest on the client and Device key store
- `docs/identity-and-auth.md` § Discovery and self-hosting and Discovery document
- `docs/identity-and-auth.md` § DPoP and Devices
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-40`, `P5-58`, `P5-71`, `P5-74` before starting.

## Requirements

1. Compose the shared session with web stores and browser provider callbacks behind the dev switch.
2. Send typed commands through the actual session, keep only verified content visible, handle blocking warnings and wipe on logout.
3. Serve the static build separately from the selected API.
4. Use an in-memory escrow fixture only for synthetic tests.
5. Use an injected DOM port with a lightweight fake in Vitest and exercise real controls in a local browser. No additional DOM package.
6. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`, `@moneta/keystore-web`, `@sqlite.org/sqlite-wasm`. Tooling uses `typescript`, `vitest`, `@types/node`, `vite`, `fake-indexeddb`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Exercise discovery, login, simulated link, verified wallet edit, key change block, reload and logout against a protocol double.
- [ ] Inspect DOM and storage after logout, and verify production dev controls absent.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-75-web-session.md` passes.

## Out of scope

- Physical devices, hardware keys, production credentials and styled UI.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.
