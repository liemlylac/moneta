---
id: P5-21
title: Replay signed transitions and joiner admissions
phase: 5
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-01, P5-08, P5-10, P5-12, P2b-06]
allowed_paths:
  - packages/sync-core/src/sync/replay.ts
  - packages/sync-core/test/replay.test.ts
  - packages/sync-core/test/e2e/replay.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/replay.test.ts && test -s packages/sync-core/test/e2e/replay.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/replay.test.ts test/e2e/replay.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Replay signed transitions and joiner admissions.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/crypto-spec.md` § Keyring and epochs, Replay and Concurrent transitions
- `docs/crypto-spec.md` § Genesis and Epoch transitions
- `docs/client-verification.md` § Record pipeline
- `docs/client-verification.md` § Warning catalogue
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-01`, `P5-08`, `P5-10`, `P5-12`, `P2b-06` before starting.

## Requirements

1. Build replaySpace over authenticated ordered evidence and previously pinned applied heads.
2. Use replayKeyring, replayFrom and admitJoiner as applicable, enforce schema and member_list checks, authorized parent state and genesis rules, and load key shares only after verified admission.
3. Return history by epoch, new head pins, held verdicts and attributed warnings.
4. Compare the server member hint after replay for W4 only.
5. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
6. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
7. Recheck strict RecordInner and keyring payload schemas on opened keyring records before publishing any state. Stage replay until W23 holds have been checked by the integrating caller.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Exercise genesis, linked admission, superseded and skipped changes, pending batch, false member list, non-admin share, late rival and fake genesis.
- [ ] Verify W4, W10, W14–W17, W21 and W22 without applying rejected keys.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-21-replay.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.
