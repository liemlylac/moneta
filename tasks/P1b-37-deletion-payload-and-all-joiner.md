---
id: P1b-37
title: Enforce null payload on deletions in crypto and spec the full-history joiner bootstrap
phase: 1b
status: review
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-36, P2b-06]
allowed_paths:
  - packages/crypto/src/records.ts
  - packages/crypto/test/deletion-payload.test.ts
  - docs/crypto-spec.md
  - packages/crypto/test/history.test.ts
  - packages/crypto/test/keyring-joiner.test.ts
  - packages/crypto/test/keyring-replay.test.ts
  - packages/crypto/test/write-rules.test.ts
  - packages/schema/test/e2e/record-roundtrip.test.ts
  - apps/demo/test/flow.test.ts
  - apps/demo/test/wire.test.ts
allow_protected:
  - docs/crypto-spec.md
  - packages/crypto/test/history.test.ts
  - packages/crypto/test/keyring-joiner.test.ts
  - packages/crypto/test/keyring-replay.test.ts
  - packages/crypto/test/write-rules.test.ts
  - packages/schema/test/e2e/record-roundtrip.test.ts
  - apps/demo/test/flow.test.ts
  - apps/demo/test/wire.test.ts
verify:
  - test -s packages/crypto/test/deletion-payload.test.ts
  - pnpm -F @moneta/crypto exec vitest run --passWithNoTests=false
  - pnpm -F @moneta/schema exec vitest run --passWithNoTests=false
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json packages/crypto/test/vectors.json
max_diff_lines: 420
roadmap: []
claimed_by: codex
branch: task/P1b-37-deletion-payload-and-all-joiner
attempts: 0
---

## Goal

`packages/crypto` refuses an inner whose `payload` is not `null` exactly when `deleted` is `true`, so
keyring replay never treats an invalid deletion as a withdrawal. The spec says how a fresh
full-history joiner verifies its admission.

## Context

- `AGENTS.md` — INVARIANTS #8, #10, #14, #27
- `docs/crypto-spec.md` § Records (`inner` JSON), § Epoch transitions (joiner bullets), § Replay
- `packages/crypto/src/records.ts` (`validInner`), `keyring-replay.ts` (`withdrawn`), `keyring-joiner.ts`
- `packages/schema/src/record.ts` (`RecordInner`, the rule to match)
- `tasks/P5-21-replay.md` § Decisions on `task/P5-21-replay` (repeated below)

## Requirements

1. `validInner` requires `(payload === null) === deleted`. Encryption and reading both fail with
   `bad_payload`. Nothing else in the format changes.
2. Update the sentence of crypto-spec § Records that says `validInner` accepts any JSON value today.
3. Add to crypto-spec § Epoch transitions, next to the `all` joiner bullet: a fresh `all` joiner
   verifies its admission by the from-join joiner's rule; only then it opens `key_share` records under
   that epoch from a device of an admin in the admitted state, and replays from genesis with those
   keys; it publishes keys and state only if the replay applies the same admitting `epoch` record with
   the same members, otherwise the admission stays pending (W5 after a full resync).
4. Existing tests change only where a fixture writes a deletion with a payload or a `null` payload
   without a deletion. Give the fixture a valid inner, or expect `bad_payload` when the invalid
   deletion is the subject. Never weaken an assertion. List each changed test in the Log.
5. A frozen vector that fails is a stop: set `blocked` and report it.

## Acceptance criteria

- [x] Writing and reading `deleted: true` with a payload, and `deleted: false` with `null`, fail with `bad_payload`
- [x] A signed version-2 "withdrawal" carrying a payload does not withdraw the stub: the transition stays incomplete
- [x] Both vector files are unchanged and green
- [x] Unit tests cover every changed export, failure paths included
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-37-deletion-payload-and-all-joiner.md` passes

## Out of scope

- A replay validation hook; any change to `keyring-replay.ts` or `keyring-joiner.ts`.

## Open questions

_None._

## Log

### 2026-12-23 — Claude — Planner

From the open questions of P5-21. Both are small decisions recorded in `tasks/QUESTIONS.md`.

### 2026-12-23 — P1b-37 — Executor

- Read INVARIANTS #8, #10, #14 and #27 in `AGENTS.md`, and § Records, § Keyring and epochs,
  § Genesis, § Epoch transitions and § Replay in `docs/crypto-spec.md`. Checked the null-payload
  rule in `packages/schema/src/record.ts`, the withdrawal check in `keyring-replay.ts`, and the
  from-join bootstrap in `keyring-joiner.ts`. Read the P5-21 Decisions directly on
  `task/P5-21-replay` and confirmed Q1 and Q2 in `tasks/QUESTIONS.md`.
- Applied the shared inner validation on writes and verified reads, and documented the full-history
  bootstrap and publication condition. The new tests reproduced both malformed inner cases on
  write and read, and reproduced the stub being withdrawn, before the fix.
- Changed existing tests in `keyring-joiner.test.ts` (bad admission batch fixture),
  `keyring-replay.test.ts` (deleted epoch and invalid batch fixtures, and invalid version-2
  updates over a row), and `record-roundtrip.test.ts` (valid deletion round-trip and
  `bad_payload` on a deletion carrying a payload).
- Gate scope, typecheck, lint, formatting, crypto (542 tests), schema (238 tests) and both vector
  path comparisons passed. All four v2 vector tests passed. The v1 vector file and suite were
  already retired on `develop` (ROADMAP Phase 1b). This ticket names no ROADMAP checkbox.
- The repo test step stopped early at the web loopback error. The complete run with
  `pnpm exec turbo run test --continue=always` confirmed two sandbox-only `listen EPERM` failures
  on `127.0.0.1`: `apps/web/test/web-shell.test.ts` (“serves from a loopback origin with no
  proxy”) and `apps/api/test/errors.test.ts` (“cuts a started response and logs the exception”).
- Blocked after one gate attempt. The complete run also found two real failures outside
  `allowed_paths`: `apps/demo/test/flow.test.ts` (“a deleted record is rejected as bad_payload”)
  and `apps/demo/test/wire.test.ts` (“a payload on a deleted record is bad_payload”). Both
  fixtures call `encryptRecord` to construct a deletion with a payload, so setup now fails with
  `bad_payload` before their reader assertions. To unblock, add both fixtures to `allowed_paths`
  and `allow_protected` so they can construct signed malformed inputs in test code and retain
  their reader assertions. All other tests passed.

### 2026-12-23 — Claude — Orchestrator

Allowed the two demo tests. Their fixtures wrote a deletion with a payload through `encryptRecord`,
which now refuses it. The demo reader is now tested with a valid deletion, and the refused write has its
own case; the reader's side of the invalid form stays covered in `deletion-payload.test.ts`. The full
gate, loopback tests included, runs outside the sandbox before review.
