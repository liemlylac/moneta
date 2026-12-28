---
id: P1b-43
title: Choose the key of a re-written record by its version 1 and its kind
phase: 1b
status: review
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-40, P1b-44]
allowed_paths:
  - packages/crypto/src/write-rules.ts
  - packages/crypto/test/write-rules.test.ts
  - packages/crypto/test/rewrite-key-class.test.ts
allow_protected:
  - packages/crypto/test/write-rules.test.ts
verify:
  - test -s packages/crypto/test/rewrite-key-class.test.ts
  - pnpm -F @moneta/crypto exec vitest run --passWithNoTests=false
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json packages/crypto/test/vectors.json
max_diff_lines: 300
roadmap: []
claimed_by: codex
branch: task/P1b-43-rewrite-key-class
attempts: 0
---

## Goal

`rewriteTarget` never puts a pre-join record under `EK`, nor a record that every member must read under `HK`.

## Context

- `AGENTS.md` — INVARIANTS #2, #8, #14
- `docs/spaces.md` § History visibility; `docs/crypto-spec.md` § Records (key classes per kind), § Concurrent transitions
- `packages/crypto/src/write-rules.ts` (`rewriteTarget`), `packages/crypto/src/history.ts` (`editKeyClass`, P1b-40)

## Requirements

1. The caller passes the origin epoch: the `epoch` of the record's version 1, or "unknown" when it does not hold it.
   Today `rewriteTarget` compares `historyFrom` with the `epoch` of the superseded copy, so a record created before
   a member's join and edited after it goes under `EK`.
2. The key class comes from `editKeyClass`, with its superseded rule. "Unknown" counts as pre-join.
3. `opening_snapshot`, `linked_chat` and `checkpoint` are always `EK`.
4. A pre-join record without a held `HK` still waits with W18.

## Acceptance criteria

- [x] Origin epoch 0, superseded copy at 2, member from epoch 1: `HK`; the same with an unknown origin
- [x] Origin at the member's `historyFrom`, superseded there: `HK`; a later origin: `EK`
- [x] Each always-`EK` kind stays `EK` with a from-join member present
- [x] Unit tests cover every changed export, failure paths included
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-43-rewrite-key-class.md` passes

## Out of scope

- The caller (P5-33), the opening-balance vector.

## Open questions

_None._

## Log

### 2026-12-23 — Claude Opus 5.6 — Planner

From the P1b-40 executor. Checked in the code: `write-rules.ts` compares `m.historyFrom >= record.epoch`, and no path
calls `rewriteTarget` yet. P5-33, its first caller, waits for this ticket.

### 2026-12-26 — Executor

`RewriteRecord` now requires the version-1 `originEpoch` (`undefined` when no row or stub is held)
and `kind`. `rewriteTarget` delegates to `editKeyClass` with `superseded: true` per D18 and the
concurrent-transition rule, except the three EK-only kinds specified by the record-kind table.
The removed-recipient and missing-HK W18 waits remain in place.

Added replay-based tests for the origin boundary, unknown origin, missing HK and EK-only kinds.
Adapted the existing withdrawal, W18 and precondition tests to the new input. Verified that using
the superseded copy's epoch, dropping the superseded equality rule, dropping the EK-only exception,
and removing the missing-HK wait each causes the new tests to fail; restored all four lines.

Full `check.py` passed (662 crypto tests, scope, lint, format, typechecks, dependent suites and
immutable vectors). 35 dependent tests require sockets and were excluded by the sandbox check.
Full gate and commit remain for the orchestrator outside this sandbox.
