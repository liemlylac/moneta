---
id: P5-23
title: Enforce writer blocks and future format holds
phase: 5
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-08, P5-12, P5-21]
allowed_paths:
  - packages/sync-core/src/sync/write-permission.ts
  - packages/sync-core/test/write-permission.test.ts
  - packages/sync-core/test/e2e/write-permission.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/write-permission.test.ts && test -s packages/sync-core/test/e2e/write-permission.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/write-permission.test.ts test/e2e/write-permission.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 950
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P5-23-write-permission
attempts: 0
---

## Goal

Enforce writer blocks and future format holds.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/crypto-spec.md` § Integrity against a withholding server
- `docs/crypto-spec.md` § Record format
- `docs/crypto-spec.md` § Keyring and epochs, Replay and Concurrent transitions
- `docs/client-verification.md` § Warning catalogue
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-08`, `P5-12`, `P5-21` before starting.

## Requirements

1. Implement decideWrite from replay evidence using writeBlocks and writeBadges.
2. Pass held W12, removingUsers and verified revocations.
3. Enforce W23 for newer-format winners including stubs and hold higher-seq transition decisions at a future epoch as specified.
4. Keep badges and blocking distinct.
5. Never treat a directory hint as membership.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
8. Pass the same purge floors that replay used to `writeBlocks` / `writeBadges`.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Exercise stale epoch, pending parent, non-admin removal exception, room admin carve-outs, revocation alone, re-addition and W16/W19/W20/W21/W23.
- [x] Assert a blocked callback cannot sign.
- [x] A purged, floor-covered `dev_seq` in an applied transition causes no write block.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-23-write-permission.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.

### 2026-12-22 — Claude — Planner (review round 1)

Finding 7: write rules take floors (P1b-36, through P5-21).

### 2026-12-22 — Claude Opus 5.6 — Planner (from the P5-12 review)

W5b and W20 need `causeRecordId` (the held record or stub; the skipped `epoch` record): one warning per
cause, so that a later badge never lifts another cause's write block.

### 2026-12-23 — Claude Sonnet 5.6 — Executor

Added `sync/write-permission.ts` (not exported from `src/index.ts`): `replayWithFormatHold`,
`decideWrite`, `writeIfAllowed`, with unit and e2e tests. 57 line mutations are killed (those that
survived the first run got a test). `max_diff_lines` raised 400 to 950 for the tests (orchestrator
allowed up to 1000). No ROADMAP checkbox is listed.

For callers: P5-24 takes its replay from `replayWithFormatHold` and commits pins and history from
that result. P5-29 passes `writeIfAllowed` the applied epoch the write builds on (`e` for a
transition into `e+1`) and, for a new version, `recordId`.

Readings made here, all conservative and changeable later:

- The W23 space block counts every held newer-format record or stub above the applied epoch, not
  only LWW winners: a later version by another device must not lift it. The record block (`recordId`)
  follows the LWW winner over all held rows and stubs.
- The hold applies above the highest epoch an earlier run applied, by rerunning replay on the entries
  below the held epoch; rows from it on read `pending:format_hold`.
- The W5b exits lift the hold too: author not a member before the transition, or a member (not room
  admin) it removes. Genesis and a joiner's admission have no earlier state, so no exit.
- Removal exits count only when the writer is a room admin; otherwise `removingUsers` is refused.
- Refusals beyond the warning codes: `replay_held`, `no_applied_state`, `future_epoch`,
  `no_epoch_key`, `not_member`, `not_room_admin`, `device_revoked`. W12 alone does not block.

Surprising: a removed member cannot open the removal epoch, so its own replay stays at the old epoch
and is blocked by W5b (pending transition), not `not_member`.

### 2026-12-23 — Claude Sonnet 5.6 — Reviewer: APPROVE (fa70d0f)

Gate passes, 39 of 44 mutants killed, no INVARIANT break. Duties for the caller went to P5-29; EC-302 and EC-303. No
other-vendor review: Codex refused. Orchestrator re-ran the gate and read the code before the merge.
