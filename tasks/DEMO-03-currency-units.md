---
id: DEMO-03
title: Demo wallet with several currencies in their own units
phase: demo
status: done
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
claimed_by: Claude Sonnet 5.6
branch: task/DEMO-03-currency-units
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

- [x] `12.34` USD → 1234, `45000` VND → 45000, `0.29` USD → 29; `1.5` VND, `1.234` USD, `1e3`, `1,000`,
      `0` and an unsafe value are refused
- [x] Alice adds VND and USD; Bob decrypts, verifies and sees the same two balances
- [x] An unsupported currency inside a validly signed record is `bad_payload` and the rest still reads
- [x] The orchestrator opens the build in the browser pane and both currencies work

- [x] Every new or changed export has a unit test, failure paths included
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/DEMO-03-currency-units.md` passes

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.6 — Planner

Created from the human's answers of 2026-12-22 (`tasks/QUESTIONS.md` § Answered).

### 2026-12-22 — Claude Sonnet 5.6 — Executor

- Added `src/currency.ts` (`CURRENCIES`, `toCurrency`, `decimalsOf`, `parseAmount`, `formatAmount`);
  `DemoError` moved to `src/errors.ts` to avoid an import cycle, still re-exported by `flow.ts`.
  `WalletView.balance` is now `balances: Partial<Record<Currency, bigint>>`.
- `Intl` checked on Node 24.18: VND 0, JPY 0, USD 2, EUR 2. `formatAmount` passes a decimal string
  built from the integer's digits to `Intl.NumberFormat`.
- Readings: display and input use `en-US` ("." decimal, "," grouping shown but not accepted), so
  VND now reads `₫45,000` instead of `45.000 ₫`. Negative amounts stay allowed (expenses); the
  "no negative budget" answer concerns budgets, out of scope here. An edit takes the selector's
  currency, so it can move a record to another currency.
- Review: the browser check (last acceptance box before the gate items) is the orchestrator's.
  Gate passed on the first run.

### 2026-12-22 — Claude Opus 5.6 — Reviewer (orchestrator)

APPROVE at c44d82c. Browser check: Alice adds 45000 VND, 12.34 and -0.29 USD; Bob sees the same VND 45,000 and USD 12.05; `1.5` VND is refused; a flipped byte is rejected and the balances stay. Known: Edit writes the form values, currency included.
