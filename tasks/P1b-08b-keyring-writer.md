---
id: P1b-08b
title: Space keyring writer: genesis, add/remove/rotation, role change, leave, withdrawal
phase: 1b
status: blocked
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-08]
allowed_paths:
  - packages/crypto/src/v2/keyring-writer.ts
  - packages/crypto/test/v2/keyring-writer.test.ts
  - packages/crypto/test/v2/e2e/space-keyring.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/keyring-writer.test.ts
  - test -f packages/crypto/test/v2/e2e/space-keyring.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/keyring-writer.test.ts test/v2/e2e/space-keyring.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 550
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

A client can write every keyring change the spec allows, as signed, encrypted records that pass
P1b-08's validators: genesis, a transition that adds, removes or only rotates, a role change with
its rotation, a leave, the withdrawal of a refused keyring record, and the same change on a
wallet's linked chat space.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (esp. #4, #7, #12, #13, #14, #15)
- `docs/crypto-spec.md` § Keyring and epochs (withdrawal bullet), § Genesis, § Epoch transitions
  (contents 1–3, one device, one batch, consecutive `dev_seq`, "once every record its `seen` covers
  has a `seq`"), § Roles and leaving, § Other keyring rules (linked chat), § Integrity rules 4, 5,
  6 (`seen`, `keyringHead`, checkpoint after a keyring change), rule 8 (counters, withdrawal)
- `docs/spaces.md` § Spaces, § History visibility (from-join: no `HK` in the joiner's bundle)
- Merged code: `src/v2/keyring.ts` (P1b-08), `src/v2/records.ts` (`encryptRecord`,
  `keyringHeadOf`, `chainLinkOf`), `src/v2/integrity.ts` (`seenFor`)

## Requirements

1. Each builder takes the writer's device (`DeviceKeyStore`, `deviceId`), its per-space counters
   (`devSeq`, last `record_hash`), the space id, the current state and keys, recipients' verified
   key material, and `seen`; it returns the records in push order plus the new counters, and
   generates every `record_id` as a UUIDv7 (INVARIANT #7) and fresh `EK` / `HK` with
   `generateSpaceKey`. It never pushes or stores anything.
2. `buildGenesis`: the creator's `add` (role `admin`), a `member_list`, the `epoch` record (inner
   `epoch` 0, `keyringHead` null) last under `K_pub`; consecutive `dev_seq` from the device's next
   one, `prev_hash` chained.
3. `buildTransition(change)` with `change` = adds (with `historyFrom` for from-join), removes, or
   neither (a rotation): `membership` records under `EK_{e+1}`, a `member_list` iff something is
   added, then the `epoch` record under `K_pub` with `keyringHead = keyringHeadOf(parent)` and one
   `sealed` entry per member of the state at `e+1` with its role. A bundle carries `HK` only for a
   member with no `historyFrom` (INVARIANT #14). It computes the state with P1b-08's `stateAtNext`
   and refuses (throws, nothing returned) what `validateTransition` would reject: writer not an
   admin, a 7th user, no admin left, removing its own user, a recipient whose UEK binding fails.
4. `buildRoleChange(target, role)`: the standalone `membership` `role` record under `EK_e`, and in
   the same result a rotation transition into `e+1` whose `seen` covers it. Refuses a demotion that
   leaves no admin in the writer's view.
5. `buildLeave`: a standalone `membership remove` of the writer's own user under `EK_e`; not a
   transition, no `epoch` record. Its `role` field follows the answer to Open question 1.
6. `buildWithdrawal(record)`: a signed `deleted: true` version 2 of a version-1 keyring record,
   from the same device, under the newest applied epoch's `EK`; throws for any other version or
   device.
7. `buildLinkedTransitions(wallet, chat, change)`: one call returns both spaces' transitions for
   the same membership change, each with its own space id, epoch, parent and counters (crypto-spec
   § Other keyring rules).
8. Tests verify every built record with `verifyRecord` and every transition with P1b-08's
   validators; no test builds a signing input or `ChainLink` by hand.

## Acceptance criteria

- [ ] `buildGenesis` output is accepted by `validateGenesis`; `dev_seq` is consecutive and each
      `prev_hash` passes `checkChainLink`
- [ ] `buildTransition` add / remove / rotation outputs are accepted by `validateTransition`
      against the writer's state; the `epoch` record is last and opens under `kPub`, the others
      under the new `EK`
- [ ] A from-join joiner's bundle opens with flag 0 and no `HK`; a full-history member's carries
      `HK` (fails if `HK` is sealed to a from-join member)
- [ ] Each refusal in requirement 3 throws and returns no record; a recipient with an unsigned UEK
      throws before any record is encrypted
- [ ] `buildRoleChange` returns the role record and a rotation whose `seen` entry for the writer's
      device is ≥ the role record's `dev_seq`; demoting the last admin throws
- [ ] `buildLeave` writes no `epoch` record; `buildWithdrawal` refuses version 2 input and another
      device's record
- [ ] `buildLinkedTransitions` gives two transitions with different space ids, both valid
- [ ] New e2e `e2e/space-keyring.test.ts`: Alice creates a wallet (genesis), adds Bob (`all`) and
      Carol (`from-join`), then removes Bob. Bob's keys open no record of the new epoch
      (`verifyRecord` → `bad_ciphertext`); Carol opens records under the new `EK` and holds no
      `HK`; Alice's and Carol's records verify
- [ ] Unit tests for every export, failure paths included
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-08b-keyring-writer.md` passes

## Out of scope

- Replay, candidates, pulling back the writer's own transition (P1b-08c)
- `key_share` contents and opening snapshots (P1b-09); revocation-driven rotation (P1b-10)
- Push, retry and redo scheduling (sync layer); writer rule 5 checks (P1b-08e)
- `docs/`, `packages/crypto/src/index.ts`, v1 code, `vectors.json`

## Open questions

1. **Which `role` does a leave carry?** The `membership` payload always has `role`
   (crypto-spec § Keyring and epochs table), but § Roles and leaving does not say what a leave
   (`action: remove` of the author's own user, outside a transition) puts there, nor whether a
   reader checks it. The same gap exists for a transition's `remove` records.
   - A. The leaver's current role in the state at `e`; a reader treats a leave (or `remove`) whose
     `role` differs from that state as invalid (W14 for a leave, W10 for a transition). Strict and
     deterministic; a writer must know its own current role.
   - B. `role` is ignored for `remove` (any valid enum value); writers put `member`. Simpler, but a
     signed field then carries no meaning, and readers may diverge if one later starts checking it.

   Blocks requirement 5 only (and P1b-08c's leave recognition, which follows the answer). The
   orchestrator decides (docs/ai-workflow.md § Autonomous decisions) or a spec ticket settles it;
   then set this ticket `todo`.

## Log

### 2026-12-19 — Claude Opus 5.5 — Planner

Split from P1b-08 (see its Log): the writer side of the keyring.

### 2026-12-19 — Claude Opus 5.5 — Planner (review round 1)

Review nit 12: the spec does not say which `role` a leave carries; recorded as Open question 1
with options instead of deciding, so this ticket is `blocked` on it.
