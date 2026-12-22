---
id: P1b-36
title: Accept purge floors in keyring replay, joiner admission and write rules
phase: 1b
status: blocked
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-21b]
allowed_paths:
  - packages/crypto/src/keyring-replay.ts
  - packages/crypto/src/keyring-joiner.ts
  - packages/crypto/src/write-rules.ts
  - packages/crypto/test/floors.test.ts
  - packages/crypto/test/e2e/floors.test.ts
allow_protected: []
verify:
  - test -s packages/crypto/test/floors.test.ts && test -s packages/crypto/test/e2e/floors.test.ts
  - pnpm -F @moneta/crypto exec vitest run --passWithNoTests=false
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 400
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P1b-36-replay-purge-floors
attempts: 1
---

## Goal

A `dev_seq` at or below its device's purge floor counts as held, so purged stubs do not stall replay.

## Context

- `docs/crypto-spec.md` § Integrity rules 3 and 7, § Epoch transitions ("Complete")
- EC-85 in `tasks/EDGE-CASES.md`
- `packages/crypto/src/integrity.ts` (`purgeFloors`, `stubsOnTop`)

## Requirements

1. Add optional `floors: Record<deviceId, devSeq>` (default none) to `ReplayInput`, the joiner input and `WriteInput`.
2. Transition completeness (every `dev_seq` up to the epoch record and every `seen` entry) and the W19 completeness check treat n <= floor as held. Pass floors to `stubsOnTop`.
3. Floors come from the caller, already filtered by `purgeFloors`. A floor adds no record: a batch is still made only of held entries.
4. A transition (genesis and admission included) that needed a floor, in its batch range or for a `seen` entry, and then fails validation stays `incomplete` (pending, W5 after a full resync, writes blocked). It is never skipped or marked invalid: it was not "held fully as rows".

- Keep exports internal to sync-core until P5-58 publishes them through `src/index.ts`.
- Validate inputs with Zod; cryptography only through `@moneta/crypto`; no keys, payloads or ciphertext in logs.

## Acceptance criteria

- [x] A replay with purged `dev_seq`s applies the transition with the floor and stays pending (W5 on full resync) without it, with a floor one too low, or with another device's floor. Same for joiner admission.
- [x] A stub in the batch range above the floor still keeps the transition incomplete.
- [x] Under a forged high floor, a withheld `remove` of the batch, and separately a withheld covered demotion, leave the transition pending with no W10 or W19; `writeBlocks` blocks. Serving the record then applies the transition. A replay that skips it fails the test.
- [x] With no floors every existing test is unchanged.
- [x] e2e: transitions built by `keyring-writer`, old `dev_seq`s removed, replay with `purgeFloors` of a written checkpoint reaches the same state as the full history.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-36-replay-purge-floors.md` passes.

## Out of scope

- Server implementation, UI, new endpoints or record kinds, changes to existing tests, specs or vectors.

## Open questions

**Q1 (blocks the gate).** The diff is over `max_diff_lines: 400`: 57 source lines, the rest the
required unit and e2e tests (about 460 lines). Every other gate check is expected to pass.

- (A, recommended) Rule text: `max_diff_lines: 600` (precedent: P3-17).
- (B) Keep 400 and cut about 150 test lines. That drops cases which each kill a mutant or cover an
  acceptance criterion (stubs in the batch range, the stub-on-top floor pass-through, gap-only
  detection, genesis, `replayFrom`, bad floors).

**Q2 (does not block; spec reading to confirm).** Implemented literally (requirement 4): a floor is
"needed" when the batch walk ends at a missing `dev_seq`, or any `dev_seq` in `1..seen[d]` is
missing. Every writer puts its own `dev_seq - 1` in `seen`, so once any record of the author (or of a
device in `seen`) is purged, a failing transition from it is never W10 / W19 again. An invalid
lowest-`seq` candidate then holds the decision (W5, W5b, no exit) instead of being skipped.

- (A, implemented) Rule text: "a transition that needed a floor, in its batch range or for a `seen`
  entry, and then fails validation is incomplete".
- (B) Rule text: "... needed a floor for a `dev_seq` above the parent `epoch` record's `seen` entry
  for that device ...". Records at `e` and `e+1` are above it, so withheld ones are still covered. It
  trusts the parent's author not to inflate `seen`; not analysed further.

## Log

### 2026-12-22 — Claude — Planner (review round 1)

Finding 7. The rule is derivable: completeness cites rule 3, which counts purged `dev_seq`s. Which checkpoints feed it is P5-85.

### 2026-12-22 — Claude — Planner (review round 2)

Finding 1: a floor never turns a withheld record into an invalid transition. crypto-spec should say so (QUESTIONS.md); this ticket is not blocked on it.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

`floors` is an optional field of `ReplayInput` (the joiner's input too) and `WriteInput`. Replay and
joiner pass it to `stubsOnTop`, count `dev_seq` <= floor as held, and keep a failing transition that
needed a floor `incomplete`. W19 completeness counts floors. No new exports. Status `blocked` only
for Q1.

- Zod is not a dependency of `packages/crypto` (`package.json` is outside `allowed_paths`): floors are
  checked by `integrity` (`RecordError`) in replay and by a guard in write rules (`KeyringError`).
- The author check stays `skipped` whatever the floors. `finish()` skips (`epoch_mismatch`,
  `keyring_head_mismatch`) are unchanged: they never checked completeness.
- Stubs in the batch range keep a transition incomplete whether or not a floor covers them.
- Found, not changed: a covered `key_share` withheld under a forged floor, in a transition with no
  `add`, still validates; this client then keeps that member's `historyFrom` without a warning (no
  check reads it until a later `member_list`). Requirement 4 only covers failing transitions.
- Mutation check: 13 mutants of the new source lines, all killed.
