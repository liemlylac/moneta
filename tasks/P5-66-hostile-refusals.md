---
id: P5-66
title: Test stub substitution, withdrawals and redo limits
phase: 5′
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-61, P5-78]
allowed_paths:
  - apps/cli/test/e2e/hostile-refusals.test.ts
allow_protected: []
verify:
  - test -s apps/cli/test/e2e/hostile-refusals.test.ts
  - pnpm -F @moneta/cli exec vitest run test/e2e/hostile-refusals.test.ts --passWithNoTests=false
  - pnpm -F @moneta/cli typecheck
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Test stub substitution, withdrawals and redo limits.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/client-verification.md` § Hostile-server tests
- `docs/sync-protocol.md` § Push and Push result
- `docs/crypto-spec.md` § Integrity against a withholding server
- `apps/cli/test/support/hostile-driver.ts` and `apps/cli/test/support/hostile-api.ts`
- Read the contracts and Logs of `P5-61`, `P5-78` before starting.

## Requirements

1. Run real push, pull and restart with honest and forged outcomes.
2. Track signed next versions and delivery to a separate reader.
3. Use the P5-61 driver for a distinct named Vitest case per row below. Register the listed table numbers with the manifest. Run a clean control, mutate at the API boundary, and assert exact warning codes or silence, attribution and client state. Do not mock verification or warnings.
4. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

| Case | API attack                                 | Required outcome            |
| ---- | ------------------------------------------ | --------------------------- |
| 22   | Refuse every push at the applied epoch     | W12, one redo per epoch     |
| 23   | Stub an honest push as refused             | W12, one redo, then W5      |
| 24   | Serve an accepted new record only as stub  | W5 naming its author device |
| 25   | Serve the LWW winner as stub, loser as row | W5 naming its author device |
| 27   | Tell an author "refused", serve rows to C  | W22 at C, names both        |
| 28   | Stub an honest LWW loser or old version    | no warning                  |

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `@moneta/sync-core`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Check attribution, one redo per allowed epoch, W22 on conflicting delivery and silence for the honest loser.
- [ ] Verify no chain holes or resend of stored copies.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Each named attack runs end to end through apps/cli against the lying API. No new production exports.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-66-hostile-refusals.md` passes.

## Out of scope

- Production code, new API semantics and a real server.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Split by failure mode so each suite owns one new file.
