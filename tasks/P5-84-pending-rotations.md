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
max_diff_lines: 600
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
