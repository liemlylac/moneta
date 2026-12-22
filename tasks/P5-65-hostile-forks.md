---
id: P5-65
title: Test competing branches and joiner freezes
phase: 5′
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-61]
allowed_paths:
  - apps/cli/test/e2e/hostile-forks.test.ts
allow_protected: []
verify:
  - test -s apps/cli/test/e2e/hostile-forks.test.ts
  - pnpm -F @moneta/cli exec vitest run test/e2e/hostile-forks.test.ts --passWithNoTests=false
  - pnpm -F @moneta/cli typecheck
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Test competing branches and joiner freezes.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/client-verification.md` § Hostile-server tests
- `docs/crypto-spec.md` § Keyring and epochs, Replay and Concurrent transitions
- `docs/crypto-spec.md` § Genesis and Epoch transitions
- `apps/cli/test/support/hostile-driver.ts` and `apps/cli/test/support/hostile-api.ts`
- Read the contracts and Logs of `P5-61` before starting.

## Requirements

1. Build competing signed transitions, vary arrival and seq independently and persist the original applied head across restart.
2. Test held W12 through an injected receipt state and compare actual W19 attribution.
3. Use the P5-61 driver for a distinct named Vitest case per row below. Register the listed table numbers with the manifest. Run a clean control, mutate at the API boundary, and assert exact warning codes or silence, attribution and client state. Do not mock verification or warnings.
4. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

| Case | API attack                                | Required outcome          |
| ---- | ----------------------------------------- | ------------------------- |
| 19   | Serve a lower-`seq` competitor late       | W16, state unchanged      |
| 20   | Pick the winner by assigning `seq`        | accepted; W16 where seen  |
| 30   | Admin rival below a joiner's admission    | redo awaited, then W21    |
| 31   | Admin `epoch` on a skipped competitor     | W16, W19 (accepted risk)  |
| 32   | Invalid lowest-`seq` tip naming one admin | W12 held, W19 (accepted)  |
| 33   | Record naming a skipped branch            | W20; blocks if it removes |
| 34   | Serve W20 author's checkpoint, withdrawal | W20 block stays           |

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Assert final membership, applied head, badges versus blocks, and that a later checkpoint alone cannot lift a branch block.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Each named attack runs end to end through apps/cli against the lying API. No new production exports.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-65-hostile-forks.md` passes.

## Out of scope

- Production code, new API semantics and a real server.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Split by failure mode so each suite owns one new file.
