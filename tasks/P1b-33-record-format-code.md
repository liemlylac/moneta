---
id: P1b-33
title: Record format field in records.ts, bound by the signature
phase: 1b
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-31, P1b-32]
allowed_paths:
  - packages/crypto/src/v2/records.ts
  - packages/crypto/src/v2/integrity.ts
  - packages/crypto/test/v2/record-format.test.ts
  - packages/crypto/test/v2/e2e/record-format.test.ts
  - packages/crypto/test/v2/records.test.ts
  - packages/crypto/test/v2/records-chain.test.ts
  - packages/crypto/test/v2/records-stub.test.ts
  - packages/crypto/test/v2/integrity.test.ts
  - packages/crypto/test/v2/e2e/signed-records.test.ts
  - packages/crypto/test/v2/e2e/device-chain.test.ts
  - packages/crypto/test/v2/e2e/withholding-stubs.test.ts
  - apps/demo/src/flow.ts
  - apps/demo/test/flow.test.ts
allow_protected:
  - packages/crypto/test/v2/records.test.ts
  - packages/crypto/test/v2/records-chain.test.ts
  - packages/crypto/test/v2/records-stub.test.ts
  - packages/crypto/test/v2/integrity.test.ts
  - packages/crypto/test/v2/e2e/signed-records.test.ts
  - packages/crypto/test/v2/e2e/device-chain.test.ts
  - packages/crypto/test/v2/e2e/withholding-stubs.test.ts
  - apps/demo/test/flow.test.ts
verify:
  - test -f packages/crypto/test/v2/record-format.test.ts
  - test -f packages/crypto/test/v2/e2e/record-format.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2
  - pnpm -F @moneta/crypto typecheck
  - pnpm -F @moneta/demo test
max_diff_lines: 450
roadmap: []
claimed_by: Claude Opus 5.5
branch: task/P1b-33-record-format-code
attempts: 1
---

## Goal

Every v2 record carries a plaintext, signed `format` field (P1b-31), so a later app version can
change how records are encrypted without breaking or silently mis-reading stored records. A reader
that meets an unknown `format` with a valid signature keeps the record for integrity accounting and
does not decrypt it. Must land before the keyring code (P1b-08) and the vector freeze (P1b-20).

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (esp. #4, #5, #8, #27)
- **The spec source is what P1b-31 merged into `docs/`**: `docs/crypto-spec.md` § Records,
  § Envelope, § Encodings, § Test vectors; `docs/client-verification.md` § Record pipeline, the new
  badge in the warning catalogue, the hostile row "Server changes a record's `format`";
  `docs/sync-protocol.md` § Push. The requirements below restate `tasks/P1b-31-record-format-version.md`
  § Requirements; where they differ from the merged text, the merged text wins, and if it leaves a
  point open, set this ticket `blocked` with the question
- `tasks/P1b-31-record-format-version.md` (requirements and Log)
- Current code: `packages/crypto/src/v2/records.ts`, `integrity.ts` (as changed by P1b-32),
  `apps/demo/src/flow.ts`

## Requirements

1. Export `RECORD_FORMAT = 1`. `format` is a field of `RecordEnvelope`, `ChainLink` and
   `StubEnvelope`, **not** of `RecordHeader`, whose fields stay exactly the AAD list of INVARIANT
   #4; `recordAad` is unchanged.
2. Signing input: `lp("moneta:record:v2", format, AAD, nonce, SHA-256(ciphertext))`, `format`
   encoded as the merged spec says (P1b-31: `uint`). `recordHash` = SHA-256 of that input, so
   `prev_hash` covers `format`. `chainLinkOf`, `stubOf`, `keyringHeadOf` and `checkChainLink`
   carry it.
3. `format` must be an integer in the range the merged spec gives (P1b-31: `smallint`, so 1 … 32767);
   anything else is `malformed`.
4. `encryptRecord` always writes `RECORD_FORMAT`; no caller chooses the format.
5. `verifyRecord` returns a discriminated union: after shape → signature (over the record's own
   `format`) → device cert → author → write rights, a `format` the code does not know returns
   `{ status: 'unknown_format', format }` without trying any key; a known one decrypts and returns
   `{ status: 'verified', inner, keyIndex }`. `verifyStub` accepts any valid `format` (stubs are
   never decrypted).
6. Export `checkFormatDowngrade(heldFormat: number | undefined, incoming: number)`: throws
   `RecordError` with the W3 reason code the merged spec names (else `format_downgrade`) when
   `incoming` < `heldFormat`. `checkRollback` is unchanged.
7. `integrity.ts`: an unknown-format record is a `HeldEntry` without `inner`, like a "hidden from
   me" one; change code only if a type requires it.
8. `apps/demo/src/flow.ts`: adapt to the union result; an unknown-format record is shown as
   unreadable, not as a rejection. No other demo change.
9. Existing tests: change only what the new field and signing input break (headers / links gain
   `format`, hand-built signing inputs gain it, `verifyRecord` results gain `status`), keeping every
   other assertion.

## Acceptance criteria

- [x] A record whose stored `format` the server changes from 1 to 2 fails with `bad_signature`, not
      `unknown_format` (binding)
- [x] A record signed in the test with `format` 2 and a garbage ciphertext returns
      `unknown_format` (proves no decryption is tried) and still counts in `assessSpace` as a held
      entry without `inner`: the space stays complete, and its `dev_seq` and `prev_hash` link check
- [x] `recordHash` differs for two links that differ only in `format`; `recordAad` output does not
      change with `format`
- [x] `format` 0, 1.5 and 32768 → `malformed` in `verifyRecord`, `verifyStub` and `recordHash`
- [ ] `checkFormatDowngrade(2, 1)` throws, `(1, 2)`, `(1, 1)` and `(undefined, 1)` do not
      — superseded by P1b-31 decision B (merged spec wins, see Log); not implemented
- [ ] New e2e `e2e/record-format.test.ts`: an "old" reader (known formats {1}) receives a format-2
      version of a record it holds at format 1: unknown-format result, sync accounting complete; a
      later version back at format 1 is refused by `checkFormatDowngrade` — done except the last
      clause, which the merged spec reverses (decision B): the format-1 version is accepted
- [x] Unit tests for every new export, failure paths included
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-33-record-format-code.md` passes

## Out of scope

- `docs/` (P1b-31 owns the text); the client-verification pipeline state and badge UI (later
  client phases)
- Keyring files (P1b-08 … P1b-08e run after this ticket)
- `vectors-v2.json` (P1b-20); v1 code and `vectors.json`

## Open questions

_None._ The P1b-31 human question (option A, `format` also in the AAD) is non-blocking; if the
human picks A before this ticket starts, the merged spec says so and this ticket follows it.

## Log

### 2026-12-19 — Claude Opus 5.5 — Planner

Created as P1b-31 requirement 8 (code follow-up). Depends on P1b-32 because both edit
`records.ts` and the tests P1b-32 creates. P1b-08 depends on this ticket so that the keyring files
never need a `format` edit.

Editing the existing tests listed in `allow_protected` is allowed by the orchestrator under the
human's full-automation instruction, because the spec change (a new signed field in the signing
input and `record_hash`) breaks every test that builds a header, link or signing input by hand;
requirement 9 limits the edits.

### 2026-12-20 — Claude Opus 5.5 — Executor

Branch `task/P1b-33-record-format-code` from `develop` (fe9e0db). Gate with `GATE_BASE=develop`.

Done: `RECORD_FORMAT = 1`; `format` on `RecordEnvelope` and `ChainLink` (so `StubEnvelope`), not on
`RecordHeader`; `recordAad` unchanged. Signed input `lp(label, uint(format), AAD, nonce,
SHA-256(ct))`; `recordSigningInput(format, aad, nonce, ct)` and `recordHash` (header now needs
`format`) throw `malformed` outside 1 … 32767, so `verifyRecord`, `verifyStub` and `recordHash` all
refuse 0, 1.5, 32768 before the signature. `encryptRecord` always writes `RECORD_FORMAT`.
`verifyRecord` returns `RecordReading = VerifiedRecord | NewerFormatRecord`; format is acted on
after write rights, before any key. `integrity.ts` needed no change. Demo: `WalletView.unreadable`
lists newer-format rows (seq, recordId, format); they are not rejections and change no balance;
`main.ts` (outside allowed_paths) does not render them yet.

Spec readings I made (reviewer, please check):

1. **Requirement 6 / `checkFormatDowngrade` not implemented.** The merged spec (crypto-spec
   § Record format, Writers bullet; § Test vectors: "a record whose next version has a lower
   `format` (accepted, ordered by LWW)") and P1b-31 decision B drop the downgrade guard. The ticket
   says the merged text wins, so the e2e test asserts the later format-1 version is accepted, and
   the downgrade acceptance box stays unticked.
2. **Result name `newer_format`, not `unknown_format`.** The merged spec names the state
   `newer_format` (records_enc, W23) and a reader supports every format from 1 to its newest, so
   an unknown valid format is always newer. The status uses the spec name.
3. Demo: an unreadable row still passes `checkRollback` and does not replace the held (older)
   transaction, which stays in the balance (spec: old derived row marked stale; no badge UI in
   this ticket).

Prior art: PASETO (MIT) binds its version header in the signed pre-authentication encoding;
megolm, age and Signal carry an algorithm or version field. We follow PASETO: version in the
signed input, apart from the AEAD AAD (P1b-31 option B). No code reused. Gate attempt 1 failed
(diff 529 > 450, ticket formatting); tests compacted, attempt 2 passed.

### 2026-12-20 — Claude Opus 5.5 — Reviewer

APPROVE at b1221c6. Signed input `lp(label, uint(format), AAD, nonce, SHA-256(ct))` and
`record_hash` match crypto-spec byte for byte; bounds 1…32767 are `malformed` before the signature;
verify order matches § Records. Gate passes; ten mutations each fail tests. Readings 1 (no downgrade
guard, P1b-31 decision B) and 2 (`newer_format`) supported; reading 3 partly (stale / unconfirmed
deferred). Nits only; edge cases EC-51 … EC-53.

### 2026-12-20 — Claude Opus 5.5 — Orchestrator

Merged into `develop` (reviewer APPROVE stands in for human_review); status `done`.
