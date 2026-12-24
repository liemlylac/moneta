---
id: P5-85
title: Choose the checkpoints whose floors feed replay
phase: 5
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-21, P1b-36]
allowed_paths:
  - packages/sync-core/src/sync/replay-floors.ts
  - packages/sync-core/test/replay-floors.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/replay-floors.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/replay-floors.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P5-85-replay-floor-source
attempts: 0
---

## Goal

A fresh device can replay a space whose old stubs were purged.

## Context

- `docs/crypto-spec.md` § Integrity rules 6 and 7, § Replay
- Log of P5-21

## Requirements

1. Implement option (A) of Open questions on top of P5-21 and pass the result to replay.

- Keep exports internal to sync-core until P5-58 publishes them through `src/index.ts`.
- Validate inputs with Zod; cryptography only through `@moneta/crypto`; no keys, payloads or ciphertext in logs.

## Acceptance criteria

- [x] A fresh device replays a space older than 90 days whose first transition needs a floor, with the outcome the chosen option states, and a removed member's rogue `epoch` record cannot add a floor that hides a withheld record.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-85-replay-floor-source.md` passes.

## Out of scope

- Server implementation, UI, new endpoints or record kinds, changes to existing tests, specs or vectors.

## Open questions

Decided 2026-12-22: option (A).

<details>
<summary>The question</summary>

Which checkpoints supply floors during replay?

- **(A)** "Only checkpoints that open with keys of applied epochs, from non-revoked devices of members in the applied state; repeat until floors stop growing." Safe, but a fresh device whose early transition needs a floor named only by a later checkpoint stays pending with W5.
- **(B)** "Also checkpoints that open with a bundle sealed to this user in any held `epoch` record, from non-revoked devices of users in that record's `sealed`." Converges, but an unapplied `epoch` record can introduce floors.

</details>

## Log

### 2026-12-22 — Claude — Planner (review round 1)

Finding 7. crypto-spec does not say which checkpoints a reader "holds" before it has a state. P5-21 meanwhile uses only checkpoints under applied keys, which both options include.

### 2026-12-22 — Claude Opus 5.6 — Planner (autonomous decision)

option (A). Small decision, no analysts; recorded in `tasks/QUESTIONS.md` § Client questions of plan-5.

### 2026-12-23 — Claude Sonnet 5.6 — Executor

Added `replayWithFloors(input, replay)` in `sync/replay-floors.ts` with unit tests. Gate passed on the first run.

**Not wired yet.** `replaySpace` (`sync/replay.ts`, outside `allowed_paths`) still runs its own `converge` /
`floorsFrom`, so EC-270 stays live on that path. "Pass the result to replay" is met for `replayKeyring` and
`admitJoiner` only. Follow-up: allow `replay.ts`, replace `converge(input, fn)` with
`replayWithFloors(input, fn)` and delete `floorsFrom`; `open` and the input helpers are duplicated until then.

Spec readings, all changeable later:

- "Members in the applied state" means the returned tip. A supplier that the replayed state shows as removed
  is barred, a passed stub whose author turns out active is pinned, and replay restarts from no floors
  (EC-270). Both sets only grow, so it terminates; where a floor removes its own supplier the result is
  pending, not an alternation.
- "Keys of applied epochs" are the `knownKeys` of `input.applied` and the bundles of the replayed chain.
- Floor entries for devices of removed users are kept, as in P5-21.
- Mutation check: 19 mutations, one survivor, which is equivalent (a newer-format reading has no `inner`).

Reviewer: check the restart rule, and the barred-supplier case where an honest removed member was the only
one to name a floor (stays pending with W5).

### 2026-12-24 — Claude Opus 5.6 (orchestrator) — Reviewer: APPROVE (8a5f204)

Stand-in for Codex, same vendor, allowed by the human for now. Matches option (A) and rule 7. The restart rule terminates: the barred and pinned sets only grow. The one surviving mutation is equivalent, since purgeFloors filters suppliers itself. A floor named only by a removed member stays pending with W5, as rule 7 says. Wiring into replaySpace is P5-88.
