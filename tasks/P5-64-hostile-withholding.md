---
id: P5-64
title: Test withholding and writer blocks
phase: 5′
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-61]
allowed_paths:
  - apps/cli/test/e2e/hostile-withholding.test.ts
allow_protected: []
verify:
  - test -s apps/cli/test/e2e/hostile-withholding.test.ts
  - pnpm -F @moneta/cli exec vitest run test/e2e/hostile-withholding.test.ts --passWithNoTests=false
  - pnpm -F @moneta/cli typecheck
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Test withholding and writer blocks.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/client-verification.md` § Hostile-server tests
- `docs/crypto-spec.md` § Integrity against a withholding server
- `docs/crypto-spec.md` § Keyring and epochs, Replay and Concurrent transitions
- `apps/cli/test/support/hostile-driver.ts` and `apps/cli/test/support/hostile-api.ts`
- Read the contracts and Logs of `P5-61` before starting.

## Requirements

1. Drive partial and full resync, then attempt a real signed write.
2. Serve missing evidence again to test clearance.
3. Exercise removal versus device revocation.
4. Use the P5-61 driver for a distinct named Vitest case per row below. Register the listed table numbers with the manifest. Run a clean control, mutate at the API boundary, and assert exact warning codes or silence, attribution and client state. Do not mock verification or warnings.
5. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

| Case | API attack                               | Required outcome            |
| ---- | ---------------------------------------- | --------------------------- |
| 5    | Hide or stub an `epoch` / `remove`       | W5 / W5b until it is served |
| 16   | Withhold or stub one transition record   | pending, W5, W5b; no write  |
| 17   | Member names a bogus `keyringHead`       | W5b; badge once removed     |
| 18   | Revoked device names a withheld `epoch`  | W5b; revocation no exit     |
| 27   | Record naming a pending transition       | waits, no write             |
| 35   | Non-admin transition missing a `dev_seq` | skipped at once, W10        |
| 37   | Withhold a removed user's last write     | W5 badge naming the device  |

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] A held blocking cause prevents signing.
- [ ] Distinguish a badge from a cleared cause and assert recovery only under the specified exit.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Each named attack runs end to end through apps/cli against the lying API. No new production exports.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-64-hostile-withholding.md` passes.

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
