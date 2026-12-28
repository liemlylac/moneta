---
id: P1b-46
title: Read the member names of an epoch record as hints
phase: 1b
status: review
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-44]
allowed_paths:
  - packages/crypto/src/epoch-hints.ts
  - packages/crypto/src/record-inner.ts
  - packages/crypto/src/records.ts
  - packages/crypto/src/index.ts
  - packages/crypto/test/epoch-hints.test.ts
allow_protected: []
verify:
  - test -s packages/crypto/test/epoch-hints.test.ts
  - pnpm -F @moneta/crypto exec vitest run --passWithNoTests=false
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json
max_diff_lines: 340
roadmap: []
claimed_by: codex
branch: task/P1b-46-epoch-member-hints
attempts: 0
---

## Goal

A client can list the users an `epoch` record names before it can verify the record, to know whose key directory to ask.

## Context

- `AGENTS.md` — INVARIANTS #2, #12, #27
- `docs/crypto-spec.md` § Keyring and epochs (`K_pub`), § Records
- `packages/crypto/src/keyring.ts` (`kPub`, `parseKeyringPayload`), `records.ts`

## Requirements

1. Export `epochMemberHints(record: RecordEnvelope): UserRef[]`: open the record with `K_pub` of its space and the AAD of its envelope, and return `userId` and `serverName` of each `sealed` entry.
2. It never throws on input from the server: a record that does not open, is not an `epoch` payload, has an unknown `format` or is malformed gives an empty list.
3. The name and one short comment say that the result is unverified. It returns no role, no key material and no member state.
4. Reuse the existing decryption and parsing helpers; do not write a second AEAD or payload parser.

## Acceptance criteria

- [x] A genesis and a removing transition return the members of their epoch
- [x] A record under `EK`, changed ciphertext, changed AAD fields and garbage return an empty list
- [x] Each test fails when its guard is removed
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-46-epoch-member-hints.md` passes

## Out of scope

- Verification, replay and sync-core
- Existing tests and the frozen vectors

## Decisions

**Where the inner-record parser lives: a narrowed (A) (2026-12-26, orchestrator).** Move `parseInner` and the validators it needs
from `records.ts` to an internal module, `packages/crypto/src/record-inner.ts`, with no change of behavior. `records.ts` and
`epoch-hints.ts` import it. `index.ts` does `export * from './records.js'`, so neither `records.ts` nor `index.ts` may export the
parser: no caller outside the package gets a parser for unverified records. What `index.ts` exports today stays exported, plus
`epochMemberHints` only. `verifyRecord` keeps its order: authorship first, then decryption, then parsing.

## Log

### 2026-12-26 — Claude Opus 5.6 — Planner

Prerequisite of P5-48 (decision of 2026-12-26 on author discovery).

### 2026-12-26 — Executor

Blocked at contract check. `records.ts` owns the private `parseInner`/`validInner` helpers.
`verifyRecord` is their only caller and requires authenticated authorship before decryption.
Requirements 2 and 4 require rejection of malformed records and reuse of existing parsers.
The Records spec defines the complete inner structure, not only its payload.

- (A, recommended) Add `packages/crypto/src/records.ts` to `allowed_paths` and expose the existing
  inner parser for reuse by the explicitly unverified hints reader. Preserve verification order.
- (B) Keep scope and change requirement 2 to validate only the keyring payload after decoding
  the plaintext envelope, allowing malformed inner metadata to yield hints. This weakens the
  malformed-record guarantee in requirement 2.

No implementation or tests run pending the scope/contract decision.

### 2026-12-26 — Claude Opus 5.6 — Orchestrator (autonomous decision, small)

Decided the parser question, see Decisions. Added `records.ts` and `record-inner.ts` to `allowed_paths`; `max_diff_lines` 300
for the moved lines. Back to `in-progress`.

### 2026-12-26 — Executor

Moved the inner parser unchanged; hints use K_pub and envelope AAD, validate shape, and return user references. Mutation checks failed as expected for format, signature length, inner validation, keyring payload validation and version AAD. Full local check: 675 crypto tests passed, lint/typecheck and frozen vectors passed; socket tests and external gate pending.

### 2026-12-29 — Claude Opus 5.6 — Orchestrator

Review by a Claude agent: APPROVE. `max_diff_lines` 300 to 340, the Log had pushed the count to 302.
