---
id: P1b-37
title: Enforce null payload on deletions in crypto and spec the full-history joiner bootstrap
phase: 1b
status: in-progress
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
allow_protected:
  - docs/crypto-spec.md
  - packages/crypto/test/history.test.ts
  - packages/crypto/test/keyring-joiner.test.ts
  - packages/crypto/test/keyring-replay.test.ts
  - packages/crypto/test/write-rules.test.ts
  - packages/schema/test/e2e/record-roundtrip.test.ts
verify:
  - test -s packages/crypto/test/deletion-payload.test.ts
  - pnpm -F @moneta/crypto exec vitest run --passWithNoTests=false
  - pnpm -F @moneta/schema exec vitest run --passWithNoTests=false
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json packages/crypto/test/vectors.json
max_diff_lines: 260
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

- [ ] Writing and reading `deleted: true` with a payload, and `deleted: false` with `null`, fail with `bad_payload`
- [ ] A signed version-2 "withdrawal" carrying a payload does not withdraw the stub: the transition stays incomplete
- [ ] Both vector files are unchanged and green
- [ ] Unit tests cover every changed export, failure paths included
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-37-deletion-payload-and-all-joiner.md` passes

## Out of scope

- A replay validation hook; any change to `keyring-replay.ts` or `keyring-joiner.ts`.

## Open questions

_None._

## Log

### 2026-12-23 — Claude — Planner

From the open questions of P5-21. Both are small decisions recorded in `tasks/QUESTIONS.md`.
