---
id: P5-63
title: Test false directory, membership and genesis claims
phase: 5′
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-61]
allowed_paths:
  - apps/cli/test/e2e/hostile-trust.test.ts
allow_protected: []
verify:
  - test -s apps/cli/test/e2e/hostile-trust.test.ts
  - pnpm -F @moneta/cli exec vitest run test/e2e/hostile-trust.test.ts --passWithNoTests=false
  - pnpm -F @moneta/cli typecheck
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Test false directory, membership and genesis claims.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/client-verification.md` § Hostile-server tests
- `docs/crypto-spec.md` § Device certificate and Device revocation
- `docs/identity-and-auth.md` § Identity and Contacts
- `docs/crypto-spec.md` § Genesis and Epoch transitions
- `apps/cli/test/support/hostile-driver.ts` and `apps/cli/test/support/hostile-api.ts`
- Read the contracts and Logs of `P5-61` before starting.

## Requirements

1. Compare trusted local pins and verified recipients before and after the attack.
2. Observe the outbound seal or write spy as well as warnings.
3. Use the P5-61 driver for a distinct named Vitest case per row below. Register the listed table numbers with the manifest. Run a clean control, mutate at the API boundary, and assert exact warning codes or silence, attribution and client state. Do not mock verification or warnings.
4. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

| Case | API attack                                 | Required outcome            |
| ---- | ------------------------------------------ | --------------------------- |
| 6    | Serve a key directory without a revocation | W2                          |
| 7    | Replace a contact's UMK                    | W1b                         |
| 8    | Add a user to `spaces/*/members` only      | W4, user receives no key    |
| 13   | Change the server key                      | W7                          |
| 14   | `membership` not from its `epoch`'s device | W14                         |
| 15   | Serve a non-admin's `add` or `key_share`   | W10, state unchanged        |
| 21   | Serve a second `epoch = 0` record          | W15, state unchanged        |
| 22   | Serve a fake genesis first to a new device | own user's chain kept       |
| 9    | Serve a wrong `parentSpaceId`              | wallet's chat unchanged     |
| 38   | Member deletes the chat link               | W24 until an admin restores |

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] No injected member receives a key.
- [ ] Discovery changes block login and the newly linked device retains its own genesis chain.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Each named attack runs end to end through apps/cli against the lying API. No new production exports.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-63-hostile-trust.md` passes.

## Out of scope

- Production code, new API semantics and a real server.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Split by failure mode so each suite owns one new file.

### 2026-12-22 — Claude Opus 5.6 — Planner

Rows follow the 38-row attack table of P2b-05a; the new rows are assigned here.
