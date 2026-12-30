---
id: P5-97
title: Spec which of two live opening snapshots an admin keeps
phase: 5
status: in-progress
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-40]
allowed_paths:
  - docs/spaces.md
allow_protected: [docs/spaces.md]
verify:
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json
max_diff_lines: 80
roadmap: []
claimed_by: codex
branch: task/P5-97-spec-duplicate-snapshots
attempts: 0
---

## Goal

A second opening snapshot with false amounts never becomes the confirmed one because of the cleanup (EC-323).

## Context

- `docs/spaces.md` § Snapshot selection and cutoff
- `tasks/EDGE-CASES.md` EC-323; Log of `P1b-40`

## Requirements

1. Replace the rule "deletes all but the lowest id" with a choice every reader makes alike:
   - version 1 is written by the device that wrote the admitting `epoch` record, after that record, so its `dev_seq` is higher;
   - among the opening snapshots of one admission, the **first** is the one whose version 1 (row or stub) has the lowest `dev_seq`.
     Only the first counts. The others are ignored: they never enter the view and never make it unconfirmed;
   - a gap in that device's chain between the admitting record and that version 1 leaves the view unconfirmed. State what holds when
     version 1 of a record was purged while a later version by an admin is live.
2. A full-history room admin may delete the records that are not the first. All admins pick the same ones, so no order of their
   deletions removes the first. Deleting the first itself stays possible for an admin on purpose and leaves K unconfirmed.
3. Attack your own text before you finish, with the cases of the Log below, a withheld version 1, a re-invited member and a stub of
   another record kind that K cannot open. If one of them ends confirmed with a wrong amount or blocks K for ever, set `blocked`.
4. Change no other rule, no signed field and no payload.

## Acceptance criteria

- [ ] The rule is written once, in the section named above
- [x] The Log walks through: a demoted inviter's false record with a lower id; two admins at once; a false record that names a false `cut`
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-97-spec-duplicate-snapshots.md` passes

## Out of scope

- Code (P5-35 implements it).

## Open questions

_None._ (Answered in the Log, 2026-12-30.)

## Log

### 2026-12-30 — Claude Opus 5.6 — Planner

EC-323 had to be decided before P5-35. Decided under the rule of 2026-12-30; Codex gives the second view as the executor.

### 2026-12-30 — Codex — Executor — blocked

- EC-323: a demoted inviter adds L below genuine H. At the same valid cut the true sum is 100.
  If L seals 900 to everyone, both admins keep H. But each recipient gets a separate HPKE seal
  (crypto-spec § Sealed opening balances). L can seal 100 to admins and 900 to K. Both keep L,
  delete H and K can confirm 900 even with every other confirmation condition satisfied.
- Race: instead L seals 100 to A and 900 to B and K. H seals 100 to all. Both ordinary records
  are live, with identical valid cuts and correct config and covered ids. Both full-history room
  admins are confirmed and pull before either writes. A matches both, keeps L and deletes H.
  B matches only H, keeps H and deletes L. Each signed deletion wins on a different id, so both
  disappear. K stays unconfirmed. No live winner remains for the later-version rule to repair.
- False cut: L claims a device sequence beyond verified history. Missing copies cannot be counted
  as zero. If H matches, H is the only proven match. If neither matches, rewriting L at the
  admin's smaller cut violates the later-version floor. Acceptance alone cannot prove a winner.
- Requirement 2 mandates blocking. No spec edit, code tests, mutations or gate run.

### 2026-12-30 — Claude Opus 5.6 — Orchestrator (security decision, both views)

- **Codex (ChatGPT):** the comparison rule loses both records in a race and trusts a seal that can differ per recipient. It proposes to
  keep the lowest id and overwrite it first, or to stop cleaning up. Both findings are right.
- **Claude:** both proposals leave a way to keep K unconfirmed for ever with an invented `cut`. The signed `dev_seq` already orders the
  records of the admitting device, so the first one can be named without comparing amounts, and a later false record cannot displace it.
- **Decided:** the first by `dev_seq` (requirements 1 to 3 rewritten). The inviter stays trusted for the first version 1, as today.
