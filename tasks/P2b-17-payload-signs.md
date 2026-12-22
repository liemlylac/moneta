---
id: P2b-17
title: Refuse negative budgets and non-positive exchange rates
phase: 2b
status: in-progress
size: S
risk: medium
tier: B
human_review: optional
depends_on: [P2b-08]
allowed_paths:
  - packages/schema/src/payload.ts
  - packages/schema/test/payload-signs.test.ts
  - docs/spaces.md
allow_protected:
  - docs/spaces.md
verify:
  - pnpm -F @moneta/schema --fail-if-no-match exec vitest run test/payload-signs.test.ts --passWithNoTests=false
  - pnpm -F @moneta/schema test
max_diff_lines: 160
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P2b-17-payload-signs
attempts: 0
---

## Goal

A budget is never negative and an exchange rate is always above zero, fixed before real data exists.

## Context

- `AGENTS.md` INVARIANTS #6, #27; `docs/spaces.md` § Wallet payloads; EC-158

## Requirements

1. `BudgetPayload.amount` (also inside `opening_snapshot.config.budgets`) is a safe integer of at least 0.
2. `TransactionPayload.fxRateMicro`, when present, is a safe integer above 0.
3. `docs/spaces.md` § Wallet payloads states both rules. Transaction amounts, balances and
   `balance_adjustment.delta` keep their sign.

## Out of scope

- Fetching or comparing online rates, conversion between currencies; the rest of EC-158

## Acceptance criteria

- [ ] Budget -1 fails, 0 and 1 pass, on its own and inside a snapshot
- [ ] Rate -1 and 0 fail, 1 passes, absent passes; a negative transaction amount still passes

- [ ] Every new or changed export has a unit test, failure paths included
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-17-payload-signs.md` passes

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.6 — Planner

Created from the human's answers of 2026-12-22 (`tasks/QUESTIONS.md` § Answered).
