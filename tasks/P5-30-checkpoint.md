---
id: P5-30
title: Queue checkpoint updates and filtered accounting
phase: 5
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-08, P5-20, P5-29, P2b-05a]
allowed_paths:
  - packages/sync-core/src/sync/checkpoint.ts
  - packages/sync-core/src/sync/queue.ts
  - packages/sync-core/test/checkpoint.test.ts
  - packages/sync-core/test/e2e/checkpoint.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/checkpoint.test.ts && test -s packages/sync-core/test/e2e/checkpoint.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/checkpoint.test.ts test/e2e/checkpoint.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 750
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

- [x] Test day boundary, membership churn, revocation, a gap and top stub, rotation within a day and restart.
- [x] Decrypt the queued copy and verify floors and head match accepted evidence.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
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

### 2026-12-30 — Codex — Executor

- Schedule on open, timer and applied rotation using local receivedAt. Receipts do nothing.
- P5-29 owns Q7 accounting and immutable closes. Its stale_parent prevents duplicate creation.
- Tests caught inverted receipt handling, a day boundary off by one, lost parent and ignored rotation. Restored all four.
- Skill check passed (1,179 sync-core tests). Two web tests need sockets. Focused tests and typecheck passed.
- Exhaustive guard coverage unproved. No standalone gate or commit.

### 2026-12-30 — Claude Opus 5.6 — Review: CHANGES REQUESTED

Schedule, day boundary, parent choice and the split with the closing checkpoint are right. One finding.

1. **Another member can stop this device's checkpoints for good.** `payload.ts` lets every member write a `checkpoint`, with no rule on who
   may write the next version. If Bob writes version 2 of Alice's ordinary checkpoint (another checkpoint, other content or a deletion),
   the winner is not hers, so the loop in `checkpoint.ts` finds no parent. Creation then fails with `stale_parent`, because `ordinary` in
   `queue.ts` still counts her old version, and `checkpoint()` returns `undefined` forever without a sign. Alice's tail gap stays open.
   - Fix: in `queue.ts` an own ordinary checkpoint counts only while the winning copy of its record is this device's own checkpoint. After a
     takeover the device creates one new record. Never write over the other member's copy.
   - Tests: takeover by a checkpoint, by other content and by a deletion each lead to exactly one new record, then to updates of it; the
     same after a restart; an own LWW loser that is not yet pushed does not create a second one by itself.
   - Security view wanted: say in the Log whether this rule can be used to make Alice write without end (one new record per takeover, at
     most one per call), and whether you prefer to refuse such versions at the reader instead. Do not change the reader here.
2. A returned `stale_parent` that is not "nothing due" must not be hidden. Return `undefined` only when nothing is due.

`queue.ts` added to `allowed_paths`, `max_diff_lines` raised to 750 for this.

### 2027-01-01 — Codex — Executor

- Moved ordinary checkpoint scheduling into the queue lock. Only this device's verified winning checkpoint can be the update parent; a takeover leaves that record untouched and starts one replacement record. Scheduled calls validate the applied head, and only a not-due checkpoint returns no change; `stale_parent` errors propagate.
- Added e2e coverage for checkpoint, transaction and deletion takeovers, with and without restart, plus malformed scheduled-head refusal. Existing tests cover member filtering independently of revocation, rotation/close ordering, day boundary, writer blocks and restart.
- Security reading: a takeover can induce one new checkpoint, at most one per call; repeating takeovers can induce repeated writes. Prefer a reader refusal for stronger amplification control, but that changes protocol acceptance and is outside this ticket; no reader rule was changed.
- Mutation check: removing the own-author filter made both takeover checkpoint cases fail; restored it. Focused tests and typecheck passed. Full skill check passed (1,186 sync-core tests); two web tests require sockets and were skipped by the sandbox-aware checker. No standalone gate or commit.

### 2027-01-01 — Codex — Reviewer, recorded by Claude

### Blocking findings

Both concern test coverage of acceptance criteria.

1. **[queue.ts:204](packages/sync-core/src/sync/queue.ts:204) — Closing checkpoint exclusion.** Removing the immutable-record filter survived mutation testing. When a closing checkpoint exists without an ordinary checkpoint, this regression would suppress the required ordinary checkpoint and eventually produce `stale_parent`. Add a test covering this sequence.

2. **[queue.ts:45](packages/sync-core/src/sync/queue.ts:45) and [queue.ts:236](packages/sync-core/src/sync/queue.ts:236) — Scheduled-head validation.** Removing either guard independently survived mutation testing. Test a well-formed stale head and a malformed head containing the correct hash. Assert rejection without signing or storing.

Claude: add only these tests; no behaviour change unless a test shows a bug. Reader-side ownership is left for a later ticket.

### 2027-01-01 — Codex — Executor, fix round 1

- Added e2e coverage for a removal close created before any ordinary checkpoint; the following ordinary checkpoint gets a distinct record ID and starts at version 1.
- Split scheduled-head refusal coverage into a well-formed stale head and a malformed head carrying the current hash. Both assert no signing or storage.
- No behavior change. Focused tests passed (13); typecheck passed. Full check passed all suites (1,188 sync-core tests) but first flagged formatting in the changed test and ticket; formatted both. Gate not run.

### 2027-01-01 — Claude Sonnet 5.6 — Orchestrator

Last finding fixed and its mutation verified killed; no further Codex review. Gate scope checks, sync-core tests, typecheck, lint and format pass.
apps/api checks were not run: @sentry/core 11.29.0 is missing from the local pnpm store. No apps/api change here.
