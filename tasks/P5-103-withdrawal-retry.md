---
id: P5-103
title: Write and judge later versions of a refused withdrawal
phase: 5
status: done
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
max_diff_lines: 1400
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
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-103-withdrawal-retry.md` passes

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

### 2027-01-02 — Codex gpt-6.2-sol — Reviewer

#### Blocking findings

1. **High — Withdrawal retries bypass mandatory write permissions.**  
   [push.ts:295]

   The new retry branch signs without calling `allowed(recordId)`. A client blocked by W5b, W16, W19, W20, W21 or W23 can still seal a withdrawal, violating writer rule 5.

   **Fix:** Apply the existing write-permission guard and include it in the transactional recheck.

2. **High — A refused withdrawal can become permanently stranded.**  
   [push.ts:465]

   When the replacement transition succeeds, the original withdrawal may retain a nonempty `redoneAt` history. The pull trigger then ignores its refusal. Subsequent applied epochs never reach the new retry branch.

   **Fix:** Independently trigger repair for the latest refused withdrawal, including after restart.

3. **High — The reader accepts withdrawals encrypted under HK.**  
   [keyring-replay.ts:212]

   `isWithdrawal` tries both EK and HK. An HK-encrypted deletion can retire a transition stub despite the spec requiring EK. The subsequent payload verification cannot undo replay's earlier transition decision.

   **Fix:** Require successful opening under EK and verify write authority at the withdrawal's epoch.

4. **High — A predecessor's existence is insufficient chain verification.**  
   [keyring-replay.ts:203]

   A version 4 withdrawal can pass when version 3 exists but version 2 is missing above the purge floor. The shared predicate can retire a candidate using an invalid version chain.

   **Fix:** Require a valid version chain through the predecessor, respecting verified purge floors.

5. **High — The writer accepts arbitrary higher-version headers.**  
   [keyring-writer.ts:195]

   An ordinary version 2 content record from the same device and an older epoch satisfies the new checks. The writer cannot establish that its input represents a refused withdrawal.

   **Fix:** Require validated withdrawal provenance at the builder boundary. Cover rejected content-bearing inputs across an epoch advance.

6. **High — End-to-end acceptance criteria remain unverified.**  
   [withdrawal-retry.test.ts:90] · [push.test.ts:283]

   The crypto fixture constructs v3 directly and checks replay warnings, while the push fixture uses a mocked refusal server and manually persists an applied head. Neither exercises the complete competing-admin race through push, receipt, pull, restart and integrity assessment for all three readers.

   The receipt-removal mutation also survives. The missing-receipt test never advances the applied epoch.

   **Fix:** Exercise the full flow through the durable queue and verified pull pipeline, asserting no W5 for A, B and a fresh reader.

#### Mutation coverage

Eleven independent mutations were run and restored. Five survived the targeted tests.

| Surviving mutation                                 | Severity |
| -------------------------------------------------- | -------- |
| Remove same-device check from withdrawal predicate | Blocking |
| Remove predecessor/floor check                     | Blocking |
| Remove refused-receipt check                       | Blocking |
| Remove active-device check                         | Blocking |
| Remove latest-copy check                           | Blocking |

Add focused v3 and v4 regression coverage for these conditions.

#### Edge cases

- [integrity.ts:190] — An unopened higher row can shift W5 attribution from the original stub's author to another device when record IDs collide.
- [integrity.ts:180] — The changed default also affects ordinary records and maintenance callers that supply entries without decrypted inner data.
- [keyring-replay.ts:486] — An unopened higher version over a held keyring row receives W10 instead of its ordinary decryption verdict.

### 2027-01-02 — Claude Sonnet 5.6 — Orchestrator

Decision on the writer provenance question raised by the Codex fix run (Claude and `gpt-6.2-sol` agree): `buildWithdrawal` takes
an optional `retry` argument, **mandatory when the input version is above 1**; version 1 calls stay unchanged.

- `retry` holds the verify context without keys, the EK of the prior copy's epoch, and the receipt
  (`outcome: 'refused_stub'`, `seq`, `hash`, `signature`). The input is then the full prior envelope.
- The builder verifies before signing: `verifyRecord` succeeds under that EK only, the content is a deletion with no payload, the
  receipt matches the envelope's record hash and signature, same device and space, strictly newer applied epoch, version + 1.
- `push.ts` keeps: provenance from the refused transition batch, the latest queued copy and its persisted receipt, the historical
  EK, `allowed(recordId)` and the transactional recheck, scheduling and W12.
- The reader does not depend on receipts and accepts only EK-authenticated deletions.

Now fix all six findings of the review above.

### 2027-01-02 — Codex — Fix round

- Retry writes now require a persisted `refused_stub` receipt, the exact queued prior envelope, EK-only verification as a deletion, matching device/user, and a strictly newer applied epoch. The existing `allowed(recordId)` guard is applied before sealing and is rechecked transactionally.
- Added writer tests for missing receipt, same-epoch retry, and content-bearing prior copies across an epoch advance; existing tests cover v3, W10, W22, and reader order.
- The complete race through push receipt, verified pull, restart, and integrity assessment for A, B, and a fresh reader is still not exercised as one end-to-end flow; acceptance items 1 and 2 remain unchecked pending that coverage.

### 2027-01-02 — Claude Sonnet 5.6 — Reviewer

Review entry for the next run. The code fixes stay; what is still missing is tests (finding 6 and the five surviving mutations).

1. End to end in `packages/sync-core/test/e2e/push.test.ts`: admin B rotates before A's withdrawal arrives; through the real
   durable queue, refusal receipt, verified pull and a restart, A withdraws again at version 3; A, B and a fresh reader show no W5.
2. No second withdrawal without a new epoch, without a receipt (with the applied epoch advanced), or from a pulled stub alone,
   also after a restart.
3. A version 3 with content is W10; one over a version 1 row changes nothing and shows W22; both arrival orders end the same.
4. One test per guard that fails without it: same device, predecessor chain and purge floor, receipt match, active device, latest
   copy, HK-encrypted deletion, write permission, stranded-original repair.

Tick the acceptance boxes only when their tests exist.

### 2027-01-02 — Claude Sonnet 5.6 — Orchestrator

Correction to the decision above: the protocol's receipt is `recordId`, `outcome` and `seq` (`sync-protocol.md` § Push); it has no
hash or signature, so the builder cannot check those. "Exact receipt" means the one persisted on the queued prior copy, which
`push.ts` associates. The builder checks `outcome` and `seq` as the code does now. No crypto rule is open.

Next run: tests only, the review entry below (items 1 to 4). Change code only if a test shows a bug.

### 2027-01-02 — Claude Sonnet 5.6 — Reviewer

Missing tests, unchanged:

1. End to end in `packages/sync-core/test/e2e/push.test.ts`: admin B rotates before A's withdrawal arrives; through the real
   durable queue, refusal receipt, verified pull and a restart, A withdraws again at version 3; A, B and a fresh reader show no W5.
2. No second withdrawal without a new epoch, without a receipt (with the applied epoch advanced), or from a pulled stub alone,
   also after a restart.
3. A version 3 with content is W10; one over a version 1 row changes nothing and shows W22; both arrival orders end the same.
4. One test per guard that fails without it: same device, predecessor chain and purge floor, receipt match, active device, latest
   copy, HK-encrypted deletion, write permission, stranded-original repair.

Tick the acceptance boxes only when their tests exist.

### 2027-01-02 — Codex gpt-6.2-sol — Check round

- Focused withdrawal and push tests passed: crypto 4/4; sync-core push unit and e2e 15/15.
- Full ticket checker failed scope because the branch diff against `develop` is 636 lines, above `max_diff_lines: 600`. It also failed workspace API typecheck and tests because API packages including `pg`, NestJS, `@sentry/core` and `unplugin-swc` are unavailable. Crypto (739), sync-core (1,226), and other available package checks passed; vectors stayed unchanged.
- The reviewer-requested complete competing-admin race and individual guard regressions remain absent, so acceptance items 1, 2 and the gate remain unchecked. No additional code or test edits were made in this check round.

### 2027-01-02 — Claude Sonnet 5.6 — Orchestrator

Raised `max_diff_lines` to 1000: the tests asked for above do not fit under 600. `gpt-6-luna` did not write them in this run;
hand the next run to `gpt-6.2-sol`, effort low. Then review again. Not merged.

### 2027-01-02 — Codex — Executor

- Added a competing-admin race with real SQLite queue persistence, push receipts, signed rows/stubs through verified apply, and reopening the database before retry. The three readers see W5 before retirement (Alice) and no W5 after the accepted v3.
- Added restart cases for same epoch, advanced epoch with missing receipt, pulled stub alone, row instead of refused receipt, inactive device, permission refusal, transactional permission change, latest-copy selection, and a stranded withdrawal with persisted redo history.
- Added reader cases for foreign-device collisions, gaps through v4, the purge-floor boundary, HK deletions, and explicit W10/W22 warnings in both arrival orders. Added invalid receipt-sequence coverage.
- The stranded case failed on the original scheduling predicate. Fixed the pull trigger for the latest refused withdrawal even with redo history.
- Mutated and restored same-device, predecessor recursion, missing-predecessor floor, EK-only opening, positive receipt sequence, refused outcome, active device, latest copy, permission, transactional permission, retry epoch, stranded pull trigger, and W10/W22 classification. Each corresponding regression failed. The separate redundant short-circuit floor mutation survived; the missing-predecessor floor mutation failed.
- Focused crypto: 9 passed; sync-core push unit/e2e: 25 passed. Full checker: crypto 744, sync-core 1,236; all package typechecks passed and API tests passed except socket-dependent tests. Fixed its scoped ESLint finding and reran ESLint successfully. Frozen vectors unchanged.
- Existing test files changed: `packages/sync-core/test/e2e/push.test.ts` (new parameterized regression and shared key fixture); `packages/crypto/test/withdrawal-retry.test.ts` (additional assertions and scenarios).
- Scope checker exceeded the 1,000-line diff budget (1,155 before this log); the requested regression tests have been retained. Full gate remains unchecked. No commit made.

### 2027-01-02 — Codex gpt-6.2-sol — Reviewer

APPROVE at `ffd1e62`; both findings of the review at `9eeface` resolved, guard mutations caught. Full gate passed.
