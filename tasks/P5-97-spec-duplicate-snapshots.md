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

1. Replace the rule "deletes all but the lowest id". A room admin with full history acts only while its own view is confirmed:
   - it compares each live record with what it computes itself at that record's `cut`;
   - among the records that match, it keeps the lowest id (canonical text, bytewise);
   - when none matches, it first writes the next version of the lowest id from its own state, and deletes the others only once that
     version is accepted;
   - it deletes all the others. An admin whose view is unconfirmed deletes nothing.
2. Two admins that do this at the same time must not delete each other's kept record. State the outcome when their views differ, and
   what repairs it. If the rule above allows both records to disappear, set `blocked` with the steps.
3. Until one live record is left, K's view stays unconfirmed, as today.
4. Change no other rule, no signed field and no payload.

## Acceptance criteria

- [ ] The rule is written once, in the section named above
- [ ] The Log walks through: a demoted inviter's false record with a lower id; two admins at once; a false record that names a false `cut`
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-97-spec-duplicate-snapshots.md` passes

## Out of scope

- Code (P5-35 implements it).

## Open questions

_None._

## Log

### 2026-12-30 — Claude Opus 5.6 — Planner

EC-323 had to be decided before P5-35. Decided under the rule of 2026-12-30; Codex gives the second view as the executor.
