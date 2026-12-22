---
id: P5-62
title: Test record corruption, replay and ordering
phase: 5′
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-61]
allowed_paths:
  - apps/cli/test/e2e/hostile-content.test.ts
allow_protected: []
verify:
  - test -s apps/cli/test/e2e/hostile-content.test.ts
  - pnpm -F @moneta/cli exec vitest run test/e2e/hostile-content.test.ts --passWithNoTests=false
  - pnpm -F @moneta/cli typecheck
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Test record corruption, replay and ordering.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/client-verification.md` § Hostile-server tests
- `docs/client-verification.md` § Record pipeline
- `docs/crypto-spec.md` § Record format
- `docs/sync-protocol.md` § Conflicts and Deletion
- `apps/cli/test/support/hostile-driver.ts` and `apps/cli/test/support/hostile-api.ts`
- Read the contracts and Logs of `P5-61` before starting.

## Requirements

1. Run the content and ordering cases with valid surrounding entries and previously verified state.
2. Assert continued cursor progress, exact warning sets and derived rows.
3. Use the P5-61 driver for a distinct named Vitest case per row below. Register the listed table numbers with the manifest. Run a clean control, mutate at the API boundary, and assert exact warning codes or silence, attribution and client state. Do not mock verification or warnings.
4. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

| Case | API attack                                 | Required outcome     |
| ---- | ------------------------------------------ | -------------------- |
| 1    | Flip a byte in ciphertext, nonce or AAD    | W3, row not replaced |
| 2    | Swap two records' ciphertexts              | W3                   |
| 3    | Replay an old version of a record          | dropped silently     |
| 4    | Drop a record from the middle of a device  | W5 after resync      |
| 9    | Inject a record from an unknown device     | W3                   |
| 10   | Reorder `seq` of non-competing records     | same derived state   |
| 11   | Return the same `dev_seq` twice, differing | W9                   |
| 35   | Server changes a record's `format`         | W3                   |

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Confirm the old-version case stays silent and reordering converges.
- [ ] Each corruption variant leaves the good row intact.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Each named attack runs end to end through apps/cli against the lying API. No new production exports.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-62-hostile-content.md` passes.

## Out of scope

- Production code, new API semantics and a real server.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Split by failure mode so each suite owns one new file.
