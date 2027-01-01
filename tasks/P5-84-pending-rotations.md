---
id: P5-84
title: Persist, run and retry pending rotations
phase: 5
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-83, P5-19, P5-23, P5-28, P5-29, P5-86]
allowed_paths:
  - packages/sync-core/src/client/rotations.ts
  - packages/sync-core/test/rotations.test.ts
  - packages/sync-core/test/e2e/rotations.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/rotations.test.ts && test -s packages/sync-core/test/e2e/rotations.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/rotations.test.ts test/e2e/rotations.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 900
roadmap: []
claimed_by: codex
branch: task/P5-84-pending-rotations
attempts: 0
---

## Goal

Every derived obligation is stored, turned into a transition and retried until verified state satisfies it.

## Context

- `docs/crypto-spec.md` § Epoch transitions, Concurrent transitions and Integrity rules 5 and 8
- `docs/sync-protocol.md` § Push and Push result
- `packages/crypto/src/keyring-writer.ts`
- Logs of P5-19, P5-23, P5-29 and P5-83

## Requirements

1. `runObligations(spaceId)` persists new obligations before acting, builds the transition with `buildTransition` to the sealable recipients of P5-19, enqueues it through P5-29 and drains through an injected push port; older queued records are pushed first.
2. Never build a second batch while one is unresolved. An obligation is done only when derivation over pulled, applied state says so; store `batchId` (the `record_id` of the built `epoch` record) before the enqueue, and keep the done marker. After a refusal or lost race, redo per `redoAllowed`.
3. Honour writer blocks. A recipient that cannot be sealed (W1b, W2) keeps the obligation pending and visible; never seal to the old key and never drop the member.
4. `prepareWrite(spaceId)` runs due own obligations before content is sealed when the transport is reachable; offline it returns without blocking (EC-161). Expose `ask_admin` items as a view.
5. Await an injected `beforeEnqueue(obligation, batch)` (with the built records, whose `record_id`s name the mirror intent) before any transition is enqueued. Run only `rotate`, `remove` and `role` obligations (`role` through `buildRoleChange`); mirror intents belong to P5-82.

- Keep exports internal to sync-core until P5-58 publishes them through `src/index.ts`.
- Validate inputs with Zod; cryptography only through `@moneta/crypto`; no keys, payloads or ciphertext in logs.

## Acceptance criteria

- [x] e2e, one case per trigger of P5-83: after the run the next content record does not open with the old `EK`; after a leave the leaver gets no bundle; after a UMK rotation the old `UEK` opens no new bundle.
- [x] Kill after persist, after enqueue and after push: restart yields exactly one applied transition and no reused `dev_seq`.
- [x] A lost race redoes once per newly applied epoch; W1b keeps the obligation pending with nothing signed.
- [x] With an unresolved batch built before a UMK rotation was known, a second rotation is applied after it.
- [x] A failing `beforeEnqueue` enqueues nothing.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-84-pending-rotations.md` passes.

## Out of scope

- Server implementation, UI, new endpoints or record kinds, changes to existing tests, specs or vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner (review round 1)

Finding 2, execution.

### 2026-12-22 — Claude — Planner (review round 2)

Findings 2 and 3: batch identity decides completion; a hook lets the session record the mirror intent first.

### 2026-12-22 — Claude Opus 5.6 — Planner (plan review round 4)

Edge case from the approving review written into the requirement.

### 2026-12-26 — Claude Opus 5.6 — Planner

Follows the P5-83 decisions on `batchId` and on uncovered role changes.

### 2027-01-01 — Codex — Executor

- Implemented and tested the rotation runner, retry path and ask-admin view; full check passed once (1,190 sync-core tests; 2 web socket tests skipped).
- Blocked: ticket diff now measures 470/450 after the required ticket update; a later quick check also hit an unrelated existing queue e2e timeout (1,189 passed). Standalone gate and mutation checks were not run.
- Obligation completion uses pulled/applied history. No open crypto, signing or verification rule found.

### 2027-01-01 — Claude Sonnet 5.6 — Orchestrator

max_diff_lines 450 -> 600 (tests are more than half of the diff). Sent to review.

### 2027-01-01 — Codex — Reviewer (round 1), recorded by Claude

## Blocking findings

1. **Role changes produce a batch the server rejects.** [rotations.ts:122](packages/sync-core/src/client/rotations.ts:122)

   The standalone role record belongs to epoch `e`, while the transition belongs to `e+1`. Both receive the same batch ID. The server requires every record in a transition batch to match its transition epoch. The e2e test bypasses this restriction.

   **Fix** — Stage and receipt the standalone role record before pushing the transition. Test against a peer enforcing the server's batch contract.

2. **Concurrent runner instances can overwrite the unresolved batch identity.** [rotations.ts:37](packages/sync-core/src/client/rotations.ts:37), [rotations.ts:133](packages/sync-core/src/client/rotations.ts:133)

   Two instances sharing the same store can build competing batches and overwrite the obligation's `batchId` before enqueue validation rejects one. A successfully applied rotation can consequently fail to satisfy its obligation.

   **Fix** — Serialize execution across instances sharing the store and test concurrent runners.

3. **The retry-limit acceptance criterion lacks effective coverage.** [rotations.ts:90](packages/sync-core/src/client/rotations.ts:90)

   Removing `redoAllowed` passes every rotation test. The lost-race test exercises one successful retry but never repeated refusal at the same applied epoch.

   **Fix** — Test repeated refusals, restart persistence and retry after a newly applied epoch.

4. **The recipient-key substitution guard lacks security regression coverage.** [rotations.ts:103](packages/sync-core/src/client/rotations.ts:103)

   Removing the UEK equality check passes every rotation test. This would permit a stale, previously valid binding to receive a new key after a UMK rotation.

   **Fix** — Supply mismatched current directory and old signed binding keys. Assert that nothing is signed or enqueued.

5. **Unresolved delivery guards lack acceptance coverage.** [rotations.ts:65](packages/sync-core/src/client/rotations.ts:65), [rotations.ts:77](packages/sync-core/src/client/rotations.ts:77)

   Both the drain-backoff and unreceipted-record guard mutations survive. The tests do not establish that older unacknowledged records prevent construction of another batch.

   **Fix** — Exercise backoff, an existing unreceipted record and eventual delivery in chain order.

Claude (decided): for finding 1, stage, push and receipt the standalone role record before the transition, as the finding says. max_diff_lines 600 -> 900 for the tests.

### 2027-01-01 — Codex — Executor (fix review round 1)

- Split role changes into a standalone role record delivery and a separately enqueued epoch transition; require the role record receipt before enqueueing the transition.
- Serialize runners by local store and space across `createRotations` instances. Keep the per-runner promise cache as well.
- Added cases for separate runners, repeated refusal after restart at the same applied epoch, stale recipient binding keys, and an older queued record held by backoff then delivered before the transition. The existing lost-race case covers retry after a newly applied epoch.
- Mutation checks: removing the UEK equality guard fails the stale-binding test; removing the redo guard fails the repeated-refusal test. Restored both mutations.
- Final ticket check passed: 1,194 sync-core tests; CLI 33, mobile 7, web 28 passed. Two web socket tests were skipped by the sandbox.
- Gate checkbox remains for the committer; no open crypto, signing or verification decision was needed.

### 2027-01-01 — Codex — Reviewer (round 2), recorded by Claude

## Blocking findings

1. **Retrying after a newly applied epoch is broken.** [rotations.ts:89](packages/sync-core/src/client/rotations.ts:89)

   Once `attempts > 1`, the runner inserts the currently applied epoch into `redoneAt`. Consequently, `redoAllowed` always returns false, even after another epoch is applied.

   **Fix:** Derive the retry epoch from the previous attempt. Test repeated refusals, restart, and successful retry after a subsequent epoch is applied.

2. **The role batching regression remains undetected.** [rotations.test.ts:195](packages/sync-core/test/e2e/rotations.test.ts:195)

   The implementation now separates the role record from the transition, but restoring the original mixed-epoch batch still passes the role e2e test. Removing the role receipt guard also passes.

   **Fix:** Enforce the server's batch contract in the test peer and exercise role-record refusal before transition enqueue.

3. **Older-delivery guard coverage remains incomplete.** [rotations.test.ts:309](packages/sync-core/test/e2e/rotations.test.ts:309)

   Removing either the drain-backoff guard or the missing-receipt guard independently leaves all rotation e2e tests green.

   **Fix:** Exercise each blocking condition independently and verify that signing resumes only after delivery completes.

Claude: fix all three. Each named mutation must make a test fail.

### 2027-01-01 — Codex — Executor (fix review round 2)

- Retry eligibility now uses the applied epoch of the previous batch (`record.epoch - 1`), so a refusal is blocked at that epoch and can retry after the applied head advances.
- The e2e peer enforces one epoch per transition batch. Role-record refusal now proves no transition is enqueued until that record receives a row receipt.
- Added independent older-delivery cases for drain backoff and a missing receipt; both verify delivery resumes in chain order.
- Mutation checks: the old retry calculation failed the advanced-epoch retry test; restoring the mixed role batch failed the peer contract; removing the role receipt guard failed the refusal test; removing either older-delivery guard failed its separate test. Restored all mutations.
- Targeted rotation suite passed (22 tests). Full ticket check passed all tests and typechecks; initial check only failed Prettier on the test and ticket, then formatting was corrected.
- Gate not run in this sandbox. No crypto, signing or verification decision was open.

### 2027-01-01 — Codex — Reviewer (round 3), recorded by Claude

## Blocking finding

1. **The first refusal incorrectly consumes the allowed redo.** [rotations.ts:89](packages/sync-core/src/client/rotations.ts:89)

   The new retry calculation unconditionally adds the previous batch's base epoch to `redoneAt`. After the initial refusal, this prevents a retry at the same applied epoch, even when `attempts === 1`.

   The [crypto spec](docs/crypto-spec.md#concurrent-transitions) explicitly permits one redo after refusal, followed by at most one per newly applied epoch.

   Restoring the first-refusal allowance leaves all 21 rotation e2e tests green, confirming the coverage gap.

   **Fix** — Count previously executed redos and test the complete sequence of initial refusal, first redo, repeated refusal, restart and retry after an epoch advance.

Claude: follow crypto-spec Concurrent transitions exactly (one redo after a refusal, then at most one per newly applied epoch). Test the whole sequence the finding names.

### 2027-01-01 — Codex — Executor (fix review round 3)

- Changed retry accounting so the initial refusal gets one redo; later refusals are limited to one per newly applied epoch.
- Added direct regression coverage for the initial redo, repeated refusal, and eligibility after each epoch advance. The existing e2e case covers persisted refusal state across runner restart and retry after a competing epoch. Removing the initial-redo allowance fails the new test.
- Targeted rotation tests passed (23); full ticket check passed (1,198 sync-core tests; CLI 33, mobile 7, web 28 passed; two web socket tests skipped). Typecheck passed.
- Gate remains for the committer. No open crypto, signing or verification decision.

### 2027-01-01 — Codex — Reviewer (round 4), recorded by Claude

### Blocking finding

1. **First-refusal retry remains insufficiently covered.** [rotations.ts:99](packages/sync-core/src/client/rotations.ts:99)

   The round-three implementation fixes the retry calculation. However, forcing the runner to pass `Math.max(2, held.attempts)` suppresses the first permitted redo, and all 23 rotation tests still pass.

   **Fix** — Exercise the complete refusal, redo, repeated refusal, restart and epoch-advance sequence through `runObligations`, without manually advancing the attempt counter.

Claude: test only. Passing Math.max(2, held.attempts) in the runner must make a test fail.

### 2027-01-01 — Codex — Executor (fix review round 4)

- Added an e2e case that runs an initial transition, records its refusal, restarts the runner, and asserts the first same-epoch redo reaches `beforeEnqueue`.
- Mutation check: forcing `Math.max(2, held.attempts)` in the retry guard makes the new test fail because the redo hook is not reached. Restored the source.
- Full ticket check passed: 1,198 sync-core tests; CLI 33, mobile 7 and web 28 passed. Two web socket tests were skipped by the sandbox.
- Gate remains for the committer. No crypto, signing or verification decision was open.

### 2027-01-01 — Codex — Reviewer (round 5), recorded by Claude

APPROVE at f61e07d. Edge case: the new test stops at beforeEnqueue; the full sequence relies on separate tests.
apps/api checks of the full gate were not run: @sentry/core 11.29.0 is missing from the local pnpm store.
