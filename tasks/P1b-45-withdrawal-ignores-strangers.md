---
id: P1b-45
title: A stranger's epoch payload cannot invalidate a genuine withdrawal
phase: 1b
status: in-progress
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-44, P5-24]
allowed_paths:
  - packages/crypto/src/keyring-replay.ts
  - packages/crypto/test/withdrawal-strangers.test.ts
allow_protected: []
verify:
  - test -s packages/crypto/test/withdrawal-strangers.test.ts
  - pnpm -F @moneta/crypto exec vitest run --passWithNoTests=false
  - pnpm -F @moneta/sync-core exec vitest run --passWithNoTests=false
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json
max_diff_lines: 350
roadmap: []
claimed_by: codex
branch: task/P1b-45-withdrawal-ignores-strangers
attempts: 0
---

## Goal

A copy signed by one author never decides whether another author's withdrawal, edit or deletion of the same `record_id` is valid.

## Context

- `AGENTS.md` — INVARIANTS #2, #8, #12, #27
- `docs/crypto-spec.md` § Keyring and epochs (withdrawal bullet), § Concurrent transitions
- `docs/client-verification.md` § Record pipeline
- `packages/crypto/src/keyring-replay.ts` (`withdrawal`, `finish`); the Log of P5-24 and its review findings

Today `withdrawal` collects every version-1 entry with the same `record_id` whose payload is a keyring kind, whoever signed it. A
stranger who sends an `epoch` payload under the id of a genuine keyring record makes `sameDevice` false, so the author's withdrawal is
refused. Under the id of an ordinary record it makes every later version of that record `W10`.

## Requirements

1. Only a version 1 that the row really follows counts as its keyring version 1. Decide this from the signed chain (`prev_hash`,
   author device), as the spec allows. If the spec does not say which version 1 a withdrawal follows, set the ticket `blocked` with
   two options; do not guess.
2. A stub of version 1 keeps its present treatment: its kind is unknown.
3. The verdicts of histories without a colliding id do not change, and `vectors-v2.json` stays as it is.
4. `apply-records.ts` keeps its `W10` exception; removing it is a follow-up once this ticket is merged.

## Acceptance criteria

- [ ] A genuine withdrawal is applied with a stranger's `epoch` row under the same id, in both arrival orders
- [ ] An edit and a deletion of an ordinary record are not refused because of such a row
- [ ] A withdrawal by another device than the author's is still refused
- [ ] Each new test fails when the changed condition is reverted
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-45-withdrawal-ignores-strangers.md` passes

## Out of scope

- `packages/sync-core`, the spec, the frozen vectors

## Open questions

_None._

## Log

### 2026-12-24 — Claude Opus 5.6 — Planner

From the P5-24 review: the fix round found this outside its `allowed_paths`.
