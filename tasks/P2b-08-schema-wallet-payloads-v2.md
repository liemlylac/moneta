---
id: P2b-08
title: v2 wallet payloads (opening snapshot, balance adjustment) and the full record-kind union
phase: 2b
status: done
size: M
risk: medium
tier: B
human_review: optional
depends_on: [P2b-04, P2b-07]
allowed_paths:
  - packages/schema/src/payload.ts
  - packages/schema/src/migrate.ts
  - packages/schema/src/index.ts
  - packages/schema/test/payload-v2.test.ts
  - packages/schema/test/payload.test.ts
  - packages/schema/test/payload-chat.test.ts
  - packages/schema/test/e2e/wallet-roundtrip.test.ts
allow_protected:
  - packages/schema/test/payload.test.ts
  - packages/schema/test/payload-chat.test.ts
verify:
  - pnpm -F @moneta/schema exec vitest run test/payload-v2.test.ts test/e2e/wallet-roundtrip.test.ts --passWithNoTests=false
  - pnpm -F @moneta/schema test
  - pnpm -F @moneta/schema typecheck
max_diff_lines: 450
roadmap:
  - message, contact, opening_snapshot, balance_adjustment payloads; username rules
claimed_by: Claude Sonnet 5.6
branch: task/P2b-08-schema-wallet-payloads-v2
attempts: 0
---

## Goal

Every record kind of crypto-spec § Record kinds has a Zod payload schema, and one
`RecordPayload` union validates any decrypted payload. The ledger payloads move to their v2 form
(P2b-04): `opening_snapshot` and `balance_adjustment` are added, attachments carry their nonces,
currencies are `^[A-Z]{3}$`, times are milliseconds. This retires the v1 payload set of
`packages/schema` (AGENTS.md § Transition).

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #6, #14, #27; § Transition; Code conventions
- `docs/spaces.md` § Wallets, § Wallet payloads, § History visibility
- `docs/crypto-spec.md` § Record kinds, § JSON forms, § Files, § Records (`schema_version`)
- `packages/crypto/src/history.ts` (`OpeningSnapshotPayload`, `AdjustmentPayload`, `balanceOf`,
  the currency regex) — the schema must accept what it writes
- `packages/schema/src/payload.ts`, `record.ts`, `keyring.ts`, `identity.ts` (P2b-06, P2b-07)
- `tasks/EDGE-CASES.md` EC-60, EC-102, EC-103

## Requirements

1. In `src/payload.ts`, following spaces.md § Wallet payloads and crypto-spec § Files exactly:
   - `Currency` (`^[A-Z]{3}$`) used by every money-carrying payload;
   - `Attachment` in its v2 form (used by `TransactionPayload` and `MessagePayload`);
   - `TransactionPayload.occurredAt` in milliseconds (`time`), safe integer, non-negative;
   - `OpeningSnapshotPayload` (`balances` with unique currencies, `config` with `walletMeta`,
     `categories`, `budgets`, caps as written in spaces.md) and `BalanceAdjustmentPayload`
     (`delta` a non-zero safe integer, `at` a `time`);
   - every amount is `Money` (safe integer; never a float, INVARIANT #6);
   - all ledger payloads `strict()`.
2. `RecordPayload`: one union over every kind — ledger (`transaction`, `category`, `wallet_meta`,
   `budget`, `opening_snapshot`, `balance_adjustment`), `message`, personal (`contact` and the
   P2b-07 kinds), `checkpoint`, keyring (`KeyringPayload`). `MessagePayload` has a `.refine`, so
   use a union shape that keeps it (e.g. discriminate on `kind` first, then parse the member);
   unknown `kind` fails. Export `RECORD_KINDS` (the list of `kind` values).
3. `SCHEMA_VERSION` and `migrate` follow crypto-spec § Records after P2b-04 (one number for the
   payload set, recommended `1` for the v2 set). Keep `migrate` throwing for unknown steps.
4. Existing tests: update only fixtures that the v2 rules change (attachment shape, currency,
   `occurredAt` unit) in `payload.test.ts` and `payload-chat.test.ts`; keep every assertion's
   intent and say in the Log which fixtures changed and why.
5. `test/e2e/wallet-roundtrip.test.ts` (new file, extends the P2b-06 flow): encrypt with
   `@moneta/crypto` a transaction, an opening snapshot and a balance adjustment, verify, parse
   `inner` with `RecordInner` and the payload with `RecordPayload`; the parsed amounts equal the
   written integers.

## Acceptance criteria

- [x] Unit tests for every new or changed export, valid and failure paths: float and unsafe
      amounts, `delta: 0`, lowercase or 4-letter currency, duplicate currency in `balances`,
      attachment with a 71-byte `wrappedFileKey`, unknown keys, unknown `kind`, a `message`
      without body and attachment still rejected through `RecordPayload`, `occurredAt` negative
      or fractional
- [x] `RECORD_KINDS` equals the kinds table of crypto-spec § Record kinds (test lists them)
- [x] `pnpm -F @moneta/schema test` passes (old and new tests)
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-08-schema-wallet-payloads-v2.md` passes
- [x] ROADMAP item "`message`, `contact`, `opening_snapshot`, `balance_adjustment` payloads;
      username rules" ticked in the same commit

## Out of scope

- Balance logic (EC-100, EC-101), `packages/crypto`, the envelope (P2b-09), `apps/demo`
  (DEMO-02 adopts these schemas).

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner

Created from ROADMAP Phase 2b. The fixture updates in two existing tests are allowed because the
v2 rules (P2b-04) change the attachment shape; no assertion may be weakened.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

- Done: v2 ledger payloads in `payload.ts`; `RecordPayload` (plain `z.union`, keeps the message `.refine`) and `RECORD_KINDS` live in `index.ts`, because `identity.ts`/`keyring.ts` import `payload.ts` (import cycle). `SCHEMA_VERSION` stays 1, `migrate` unchanged. Gate passes.
- Reading: every `uuid` (ids, `recordId`, `categoryId`, `replyTo`, `txRef`) is canonical lowercase, any version; `contact.umkPub` is canonical 32 bytes and `pinnedAt` a safe `time` (§ JSON forms).
- Reading: absent `attachments` parses to `[]`; amounts and `fxRateMicro` may have any sign; snapshot `recordId`s need not be unique; `mimeType`/`icon`/`color` have no length cap (spec gives none).
- Reading: the space-kind and key-class rules of § Record kinds need record context, so the union does not check them. `contact.serverName` keeps the looser v1 `ServerName` regex (not changed here).
- Fixtures: `payload.test.ts` (v2 attachment, `occurredAt` in ms), `payload-chat.test.ts` (shared v2 attachment replaces the `nonce` form). No assertion changed.
- For the reviewer: `history.ts` is not exported from `@moneta/crypto`, so the e2e test writes its snapshot/adjustment shapes as literals instead of calling `balanceOf`/`adjustmentsFor`.

### 2026-12-22 — Claude Sonnet 5.6 — Reviewer

APPROVE at `6d24d13`; orchestrator confirmed. Gate passes; fields, bounds and caps match the spec; 71
of 76 mutants killed, the rest are test nits. Edge cases and spec questions: EC-156..EC-159.
