---
id: DEMO-05
title: Demo - edit a transaction inline in its row
phase: demo
status: done
size: S
risk: low
tier: C
human_review: optional
depends_on: [DEMO-04]
allowed_paths:
  - apps/demo/src/*
  - apps/demo/test/decimal-string.test.ts
  - apps/demo/README.md
allow_protected: []
verify:
  - pnpm -F @moneta/demo test
  - pnpm -F @moneta/demo typecheck
  - pnpm -F @moneta/demo build
max_diff_lines: 300
roadmap: []
claimed_by: Claude Opus 5.6
branch: task/DEMO-05-inline-edit
attempts: 0
---

## Goal

Asked for by the human on 2026-12-23: Edit replaces the displayed values of a row with inputs, instead of
applying the values typed in the form that adds transactions.

## Context

- `apps/demo/src/main.ts`, `apps/demo/src/currency.ts`

## Requirements

1. Edit turns the amount, currency and note of that row into inputs holding the current values.
2. Save (or Enter) writes the next version; Cancel (or Escape) writes nothing.
3. A refused value keeps the inputs open with what was typed. The add form is never read or changed.

## Out of scope

- Editing the date; merging two edits made at the same time

## Acceptance criteria

- [x] The three requirements are checked in the browser pane, for Alice and for Bob
- [x] Every new or changed export has a unit test, failure paths included
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/DEMO-05-inline-edit.md` passes

## Open questions

_None._

## Log

### 2026-12-23 — Claude — Planner and executor

The add form and the inline inputs share `transactionForm`. Checked in the browser pane: a refused amount keeps
the inputs open, Enter saves, Escape cancels, a VND row was changed to USD, Bob edited a record of Alice, and
both add forms kept their values. Saving over an edit the other user made meanwhile writes the next version on
top of it, as before.

### 2026-12-23 — Claude Sonnet — Reviewer (round 1)

APPROVE, five minor findings. Fixed after it: a refused value lost the keyboard focus; `render()` now restores
it (checked in the browser pane). The others are edge cases of the demo, in `tasks/EDGE-CASES.md`.
