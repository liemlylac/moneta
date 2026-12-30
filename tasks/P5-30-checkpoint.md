---
id: P5-30
title: Queue checkpoint updates and filtered accounting
phase: 5
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-08, P5-20, P5-29, P2b-05a]
allowed_paths:
  - packages/sync-core/src/sync/checkpoint.ts
  - packages/sync-core/test/checkpoint.test.ts
  - packages/sync-core/test/e2e/checkpoint.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/checkpoint.test.ts && test -s packages/sync-core/test/e2e/checkpoint.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/checkpoint.test.ts test/e2e/checkpoint.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by: codex
branch: task/P5-30-checkpoint
attempts: 0
---

## Goal

Queue checkpoint updates and filtered accounting.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/crypto-spec.md` § Integrity against a withholding server
- `docs/crypto-spec.md` § Keyring and epochs, Replay and Concurrent transitions
- `docs/crypto-spec.md` § Records and Record kinds
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-08`, `P5-20`, `P5-29`, `P2b-05a` before starting.

## Requirements

1. Use seenFor, completeFloors and checkpointDue with the accepted Q7 member filter.
2. Schedule an ordinary checkpoint immediately on keyring change and at most daily otherwise for opened spaces.
3. Reuse one record ID per device and space with signed next versions under EK and the applied head.
4. Honor writer blocks and never recursively schedule on checkpoint receipt.
5. Test the member-device filter separately from the revocation predicate.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
8. The closing checkpoint after a removal belongs to the queue (P5-29, requirement 11). Never create or update one here; the ordinary
   checkpoint follows it.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Test day boundary, membership churn, revocation, a gap and top stub, rotation within a day and restart.
- [ ] Decrypt the queued copy and verify floors and head match accepted evidence.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-30-checkpoint.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.

### 2026-12-26 — Claude Opus 5.6 — Planner

Requirement 8 from the P5-29 decision approved by the human.
