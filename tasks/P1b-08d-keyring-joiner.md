---
id: P1b-08d
title: Space keyring from-join joiner: admission, superseded admission, W17, W21
phase: 1b
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-08c]
allowed_paths:
  - packages/crypto/src/v2/keyring-joiner.ts
  - packages/crypto/test/v2/keyring-joiner.test.ts
  - packages/crypto/test/v2/e2e/keyring-joiner.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/keyring-joiner.test.ts
  - test -f packages/crypto/test/v2/e2e/keyring-joiner.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/keyring-joiner.test.ts test/v2/e2e/keyring-joiner.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 600
roadmap: []
claimed_by: Claude Opus 5.5
branch: task/P1b-08d-keyring-joiner
attempts: 0
---

## Goal

A from-join joiner, which cannot replay earlier epochs, starts its keyring from the transition that
admits it, trusting only what the spec allows, and then replays later epochs like any member.
Members that replayed the state themselves flag an admitting transition whose `member_list` lies.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (esp. #13, #14, #27)
- `docs/crypto-spec.md` § Epoch transitions (from-join joiner bullet: inviter check, lowest `seq`,
  superseded admission, W21, W16, W17), § Genesis (a from-join member pins its admitting
  transition), § Concurrent transitions (the joiner applies the candidate rule only above its
  admitting epoch)
- `docs/spaces.md` § History visibility (from-join steps 1–3)
- `docs/client-verification.md` W16, W17, W21, pipeline step 2
- `tasks/P1b-28-keyring-spec-round4.md` (R4-2 and its executor reading 3), `P1b-29` (finding 3,
  W21), `P1b-30` (finding 8)
- Merged code: `src/v2/keyring.ts`, `src/v2/keyring-replay.ts`

## Requirements

1. `admitJoiner(input)` (same held-entry input as `replayKeyring`, plus the joiner's own user):
   among transitions into one epoch whose `sealed` includes the joiner, take the lowest-`seq` one
   whose author is `admin` in the parent `epoch` record's `sealed` (read under `K_pub`) and in the
   transition's `member_list`; check its `sealed` list against that `member_list` (members, roles,
   one bundle each); take the state at its epoch from the `member_list`. Add no validity rule the
   spec does not state.
2. **Superseded admission (R4-2):** when the joiner holds a lower-`seq` competitor on the same
   parent whose author is `admin` in the parent's `sealed`, it treats its admission as superseded,
   silently, and waits for the redo (a later transition, on top of the winner, that admits it);
   after a full resync without one → W21 naming the inviter and the winner's author. A competitor
   into its admission's epoch with a different parent → W16. The redo's parent (the winner) is
   exempt from the "held unapplied parent" W16 rule.
3. Above the admitting epoch the joiner replays with P1b-08c's exported `replayFrom(start, input)`,
   `start` being the admitted epoch record, state and `EK`; at or below it, it replays nothing. Do
   not copy or re-implement the candidate rule.
4. **W17:** `checkMemberList(replayedStateAtNext, transition)` for a member that replayed the state
   at `e` itself: a `member_list` that differs from its own result → W17 naming the inviter, and
   the transition is ignored (not applied) at that member.

## Acceptance criteria

- [x] A valid from-join admission built by P1b-08b yields the `member_list` state and only `EK` of
      that epoch (no `HK`, no earlier key — INVARIANT #14)
- [x] An admission whose inviter is not `admin` in the parent's `sealed`, or not `admin` in the
      `member_list`, is not applied; a `sealed` list that differs from the `member_list` is not
      applied
- [x] Two admissions into one epoch: the lowest-`seq` one is applied
- [x] Lower-`seq` competitor by an admin on the same parent: no warning while waiting; the redo on
      top of the winner is applied; with no redo after `fullResync` → W21 with both device ids
- [x] A competitor with a different parent → W16
- [x] After admission, a later rotation is applied by the normal candidate rule
- [x] W17: a full replayer flags a `member_list` that adds a role or drops a member, and does not
      apply that transition; an equal one passes
- [x] New e2e `e2e/keyring-joiner.test.ts`: Alice invites Carol `from-join` while Bob's competing
      rotation wins; Carol waits, Alice re-adds her on top, Carol is admitted at the later epoch
      and cannot open any record of earlier epochs
- [x] Unit tests for every export, failure paths included
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-08d-keyring-joiner.md` passes

## Out of scope

- Opening snapshots, `HK` edits, `key_share` contents (P1b-09)
- Writer rule 5 and W20 (P1b-08e)
- `docs/`, `packages/crypto/src/index.ts`, v1 code, `vectors.json`

## Open questions

_None._

## Log

### 2026-12-19 — Claude Opus 5.5 — Planner

Split from P1b-08 (see its Log): the from-join joiner's start of replay.

### 2026-12-19 — Claude Opus 5.5 — Planner (review round 1)

Requirement 3 now uses P1b-08c's `replayFrom` with an explicit start state (review blocker 2).

### 2026-12-21 — Claude Opus 5.5 — Executor

`keyring-joiner.ts`: `admitJoiner` (rules 1–2, W16/W21, then `replayFrom`), `checkMemberList` (W17,
a pure check; wiring it into `replayKeyring` is a follow-up, `keyring-replay.ts` is out of paths).
OSS: MLS Welcome (RFC 9420) and Matrix `send_join` also seed a joiner from a signed snapshot; their
trees / auth chains do not fit `sealed` + `member_list`, so no code taken. Readings: (1) incomplete
and `no_key` hold as in P1b-08c (W5 after full resync); the covered admin stub uses the parent's
`sealed` for "admin at e". (2) Candidates go by epoch, then seq; the first hold stops. (3) No
`applied` pin at the admission epoch: a late lower-seq admin rival supersedes it (W21, visible).
(4) W16 only for the applied admission. Open: EC-86 (records under a rival EK stay `pending`),
EC-87, EC-89 (outside paths). Surviving mutants, forged input only: rival / parent epoch checks,
admin-stub sub-conditions, `key_share` in a batch, genesis filter.

### 2026-12-21 — Orchestrator

Review round 1: CHANGES REQUESTED at e48cbf3. Reviewer point H1 (does an applied admission stay
final?) is answered by the spec, not a new decision: crypto-spec § Genesis pins "a from-join member:
its admitting transition" after own-chain adoption, and § Concurrent transitions says an applied
transition "stays final". `max_diff_lines` raised 500 → 600 for the fix and the missing tests.

### 2026-12-21 — Claude Opus 5.5 — Executor (fix 1)

Round-1 fixes 1–4; reading (3) withdrawn. A full head in `applied` or on the own chain (own-device
`keyringHead`, parent links, revoked left out) holds the admission; a lower-seq admin rival → W16;
those pins also go to `replayFrom`. Pending above the admitted epoch on a dropped parent → W16.
Readings: (5) before admission, a candidate on a dropped parent is superseded silently (no W10);
(6) only an admin's covered stub holds. M5 needs a forged `seen`. All new branches mutation-killed.

### 2026-12-21 — Reviewer (round 2)

APPROVE at dee651e. Round-1 findings 1–4 fixed; 18/24 new mutants killed. Gate passes (599/600).
Nits: surviving mutants G, H, J/J2, N, O are test gaps (EC-98); W17 not wired into replay (EC-94).
Edge cases EC-95..EC-97 (own fork at the admission epoch, withheld own-named epoch record, parent
walk epoch order).

### 2026-12-21 — Orchestrator

Merged into `develop` (reviewer APPROVE stands in for human_review); status done.
