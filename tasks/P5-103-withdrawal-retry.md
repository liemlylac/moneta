---
id: P5-103
title: Write and judge later versions of a refused withdrawal
phase: 5
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-33, P5-101, P5-102]
allowed_paths:
  - packages/crypto/src/keyring-writer.ts
  - packages/crypto/src/keyring-replay.ts
  - packages/crypto/src/integrity.ts
  - packages/crypto/src/write-rules.ts
  - packages/crypto/test/withdrawal-retry.test.ts
  - packages/sync-core/src/sync/push.ts
  - packages/sync-core/test/push.test.ts
  - packages/sync-core/test/e2e/push.test.ts
allow_protected:
  - packages/sync-core/test/push.test.ts
  - packages/sync-core/test/e2e/push.test.ts
verify:
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json
  - test -s packages/crypto/test/withdrawal-retry.test.ts
  - pnpm -F @moneta/crypto exec vitest run --passWithNoTests=false
  - pnpm -F @moneta/sync-core exec vitest run --passWithNoTests=false
  - pnpm typecheck
max_diff_lines: 600
roadmap: []
claimed_by: codex
branch: task/P5-103-withdrawal-retry
attempts: 0
---

## Goal

A withdrawal refused in a race is written again after the next applied epoch, and every reader then drops the warning (EC-372).

## Context

- `docs/crypto-spec.md` § Keyring withdrawals; `docs/sync-protocol.md` § Signed offline retries
- Log of `P5-102` (cases and the code to change); Log of `P5-33`, requirement 10 (the rule this ticket replaces)

## Requirements

1. `buildWithdrawal` writes version 2 over a refused version 1, and version _n + 1_ over a refused withdrawal _n_. It refuses any other input.
2. The reader accepts a withdrawal at version 2 or higher only as an opened deletion row from the version 1 device, with the ordinary
   chain checks. `withdrawn` and `withdrawal` in `keyring-replay.ts` share one predicate.
3. `integrity.ts` does not clear W5 for a higher version it cannot open.
4. `push.ts` replaces requirement 10 of P5-33: the next withdrawal needs the exact `refused_stub` receipt and a newer applied epoch than
   the refused one. Otherwise W12 stays and later copies still go out.
5. Change existing tests only where they encode "no version 3", and list each in the Log.

## Acceptance criteria

- [x] End to end: B rotates before A's withdrawal arrives; A withdraws again at version 3; A, B and a fresh reader show no W5
- [x] No second withdrawal without a new epoch, without a receipt, or from a pulled stub alone, also after a restart
- [x] A version 3 with content is W10; one over a version 1 row changes nothing and shows W22; both arrival orders end the same
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-103-withdrawal-retry.md` passes

## Out of scope

- Server rules and the frozen vectors.

## Open questions

_None._

## Log

### 2026-12-30 — Claude Opus 5.6 — Planner

Code of P5-102.

### 2027-01-02 — Codex — Executor

- `buildWithdrawal` advances from the supplied version and requires a later applied epoch for every retry after version 2.
- Shared one reader predicate for withdrawal rows and transition retirement; versions above 2 require their immediate same-device predecessor or the purge-floor exception.
- Integrity keeps a W5 stub visible when a higher held row cannot be opened and a lower copy is a stub. Replay opts out before its own rows have been opened.
- Push retries a refused withdrawal only after the exact refused receipt and a newer applied epoch; later queue copies continue draining and W12 remains otherwise.
- Added `withdrawal-retry.test.ts` for v3 writer output, both reader arrival orders across Alice, Bob and Alice's fresh device, W10 content, W22 row preservation, unavailable-key W5, and epoch bounds.
- Updated `packages/sync-core/test/e2e/push.test.ts` for v3 after epoch advance/reload and refusal-receipt/pulled-stub guards.
- Mutated and restored the version increment, reader version floor, integrity opened-row guard, strict epoch comparison and refused-receipt branch; each focused test failed under its mutation.
- Crypto suite: 735 passed. Sync-core suite: 1,226 passed. Scoped crypto and sync-core typechecks, ESLint and Prettier passed. Frozen vectors unchanged.
- Full checker and gate reached ticket tests and verify successfully, but failed workspace API typecheck, lint and tests because API dependencies are absent (`pg`, NestJS, `unplugin-swc`, and related packages). Gate left unchecked for that reason.
- Existing test changed: `packages/sync-core/test/e2e/push.test.ts` (only the old terminal-v2 expectation and retry coverage).
