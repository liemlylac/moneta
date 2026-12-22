---
id: P5-23
title: Enforce writer blocks and future format holds
phase: 5
status: todo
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
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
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

- [ ] Exercise stale epoch, pending parent, non-admin removal exception, room admin carve-outs, revocation alone, re-addition and W16/W19/W20/W21/W23.
- [ ] Assert a blocked callback cannot sign.
- [ ] A purged, floor-covered `dev_seq` in an applied transition causes no write block.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-23-write-permission.md` passes.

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
