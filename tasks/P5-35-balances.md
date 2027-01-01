---
id: P5-35
title: Derive wallet balances and history updates
phase: 5
status: blocked
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-08, P5-26, P5-29, P5-34, P5-97, P5-101, P1b-40]
allowed_paths:
  - packages/sync-core/src/sync/balances.ts
  - packages/sync-core/test/balances.test.ts
  - packages/sync-core/test/e2e/balances.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/balances.test.ts && test -s packages/sync-core/test/e2e/balances.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/balances.test.ts test/e2e/balances.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by: codex
branch: task/P5-35-balances
attempts: 0
---

## Goal

Derive wallet balances and history updates.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/spaces.md` § Wallet payloads and History visibility
- `docs/crypto-spec.md` § Keyring and epochs, Replay and Concurrent transitions
- `docs/crypto-spec.md` § Records and Record kinds
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-08`, `P5-26`, `P5-29`, `P5-34` before starting.

## Requirements

1. Implement walletView from verified records using the approved admission cut, acceptOpeningSnapshot and balanceOf.
2. For full history count transactions once.
3. For from-join include only eligible snapshot, visible transactions and adjustments.
4. Use buildEdit and editKeyClass for edits and deletions with an atomic hidden-version plus adjustment intent.
5. Enforce caps and signed config, missing HK is a failure.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Compare full and restricted readers through join, currency change, edit, delete, duplicate delivery, multiple snapshots, partial delivery and upgrade.
- [ ] No pre-join date or plaintext leaks and totals use integer arithmetic.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-35-balances.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

1. **Verified hidden winners and stubs.** `spaces.md` § Snapshot selection and cutoff requires LWW
   over rows and stubs with verified write rights, and removes an older readable copy when a hidden
   copy wins. `crypto-spec.md` § Records rule 2 expressly checks a standalone stub without checking
   membership; rule 3 says accepted and refused stubs cannot be distinguished. `apply-records.ts`
   passes only rows to `decide`, `settle` prefers a complete readable copy over a higher hidden
   copy, and `ApplyResult.judged` exposes only readable verified copies. The evidence store does not
   carry the missing judgments. (A, recommended) settle the distinction and expose verified copy
   eligibility and key class from the apply path in a dependency ticket; keep unresolved top stubs
   unconfirmed via W5. (B) let balances derive a separate winner from raw evidence; this needs an
   explicit rule authorizing which stubs and hidden copies may displace a verified row, and risks
   disagreement with the derived view. Which contract should balance derivation use?
2. **Repair after a deleted or refused opening snapshot.** The same spec requires the eligible
   admin to restore the same id at the next version, even when version 1 was refused or purged;
   a deletion has no cut. `buildSnapshotUpdate` requires a `LiveSnapshot` payload, uses that payload
   for the admission, monotone cut and fallback config, and cannot take a deleted winner without
   inventing a payload. (A, recommended) extend the crypto writer contract to accept the verified
   admission and verified deleted/refused target independently, with explicit rules for absent
   previous cut/config. (B) authorize a separately specified repair builder with equivalent signer,
   admission, recipient and size checks. Which signing path is approved?
3. **From-join inviter's later writes.** The spec requires a confirmed own view for every write by
   such an inviter. `buildSnapshotUpdate` allows an inviter but has no own-view input and uses the
   target's payload for fallback config; sealed balances are addressed to the target and full-history
   members. (A, recommended) specify the computation from the inviter's confirmed view for later
   versions, including hidden changes the inviter cannot open, and enforce the precondition in the
   writer contract. (B) restrict later writes to full-history admins except a separately specified
   inviter repair path. Which data and signing rule should apply?

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.

### 2026-12-24 — Claude Opus 5.6 — Planner (from the P1b-40 review)

Requirements 3 and 4 still name adjustments: follow the versioned snapshots of P1b-40 instead. Before this ticket starts, a
spec ticket settles EC-323 (which of two live snapshots an admin deletes). Close EC-317 and EC-324 here with tests.
The full-history reader that compares a snapshot and flags a mismatch has no function yet: write it here.

### 2026-12-31 — Codex — Executor

Contract check blocked before implementation. The current crypto snapshot primitives and sync
copy judgments do not expose all the verification/signing inputs required by the approved spec.
See Open questions for the three decisions and proposed dependency changes. No source or tests
changed, no acceptance boxes ticked, and no gate run. No commit.
