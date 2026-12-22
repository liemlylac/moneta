---
id: DEMO-03
title: Demo wallet with several currencies in their own units
phase: demo
status: todo
size: M
risk: medium
tier: B
human_review: optional
depends_on: [DEMO-01]
allowed_paths:
  - apps/demo/src/*
  - apps/demo/test/*
  - apps/demo/README.md
allow_protected:
  - apps/demo/test/flow.test.ts
verify:
  - pnpm -F @moneta/demo test
  - pnpm -F @moneta/demo typecheck
  - pnpm -F @moneta/demo build
max_diff_lines: 420
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

In the browser demo a user picks a currency for each encrypted transaction and sees one correct
balance per currency. Today every amount is VND. Human priority, 2026-12-22: currency units and
encrypted transactions first, for the demo.

## Context

- `AGENTS.md` INVARIANTS #2, #6, #17, #27; `docs/spaces.md` § Wallet payloads (`currency`, `amount`)
- `apps/demo/src/flow.ts`, `apps/demo/src/main.ts`, `apps/demo/test/flow.test.ts`

## Requirements

1. New `src/currency.ts`: supported currencies VND, USD, EUR, JPY; the number of decimals comes from
   `Intl.NumberFormat(…, { style: 'currency', currency }).resolvedOptions().maximumFractionDigits`, not a
   hand-written table.
2. `parseAmount(input, currency)` returns a non-zero safe integer in the smallest unit, by string
   handling only: no float, `parseFloat` or multiplication of a decimal (INVARIANT #6). Refuse more
   decimals than the currency has, grouping separators, exponents and unsafe values.
3. `formatAmount(minorUnits, currency)` accepts a safe integer or bigint and formats without losing
   precision.
4. The encrypted payload carries the chosen `currency`; Zod accepts only the supported ones after
   decryption. `readWallet` returns `balances`, one per currency present, summed as `bigint`, never
   mixed or converted.
5. UI: a currency selector next to the amount for add and edit, balances listed per currency. The
   server panel still shows no amount or currency.
6. `flow.test.ts` changes only for the new signatures and `balances`; every attack test stays.

## Out of scope

- Exchange rates and conversion of any kind, budgets, the wire format (DEMO-02), styling

## Acceptance criteria

- [ ] `12.34` USD → 1234, `45000` VND → 45000, `0.29` USD → 29; `1.5` VND, `1.234` USD, `1e3`, `1,000`,
      `0` and an unsafe value are refused
- [ ] Alice adds VND and USD; Bob decrypts, verifies and sees the same two balances
- [ ] An unsupported currency inside a validly signed record is `bad_payload` and the rest still reads
- [ ] The orchestrator opens the build in the browser pane and both currencies work

- [ ] Every new or changed export has a unit test, failure paths included
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/DEMO-03-currency-units.md` passes

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.6 — Planner

Created from the human's answers of 2026-12-22 (`tasks/QUESTIONS.md` § Answered).
