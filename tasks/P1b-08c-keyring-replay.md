---
id: P1b-08c
title: Space keyring replay: genesis pinning, concurrent transitions, superseded records
phase: 1b
status: review
size: L
risk: high
tier: A
human_review: required
depends_on: [P1b-08b]
allowed_paths:
  - packages/crypto/src/v2/keyring-replay.ts
  - packages/crypto/test/v2/keyring-replay.test.ts
  - packages/crypto/test/v2/e2e/keyring-concurrency.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/keyring-replay.test.ts
  - test -f packages/crypto/test/v2/e2e/keyring-concurrency.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/keyring-replay.test.ts test/v2/e2e/keyring-concurrency.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 1400
roadmap: []
claimed_by: Claude Opus 5.5
branch: task/P1b-08c-keyring-replay-fix1
attempts: 1
---

## Goal

A full-history member's client rebuilds the member list and keyring of a space from verified
records alone (crypto-spec § Replay), picks the same winner among competing transitions as every
other honest client, and classifies every keyring-related record as applied, pending, superseded,
skipped or invalid with the warning the spec names.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (esp. #12, #13, #27; #27's `seq` exception is H1, accepted 2026-12-16)
- `docs/crypto-spec.md` § Genesis (own-chain adoption, W15), § Epoch transitions (Complete, All or
  nothing), § Roles and leaving (role change effect, leave, W14), § Replay, § Concurrent
  transitions (candidates, lowest `seq`, superseded, W16, W9, writer pulls back its own), § Keyring
  and epochs (withdrawal bullet, W22), § Records (key class, `superseded`), § Integrity rules 3, 4
- `docs/client-verification.md` § Record pipeline steps 2, 5, state table, W5, W9, W10, W14, W15,
  W16, W22
- `docs/sync-protocol.md` § Push (tip rule: context only, the server half is Phase 3)
- `tasks/P1b-27-keyring-rules-spec.md`, `P1b-28`, `P1b-29`, `P1b-30` Logs (readings and walks)
- Merged code: `src/v2/keyring.ts`, `src/v2/keyring-writer.ts`, `src/v2/integrity.ts`
  (`stubsOnTop`, `assessSpace`)

## Requirements

1. `replayKeyring(input)` is a pure function. `input`: the held entries of one space (verified
   rows with their `seq`, opened payload or "not opened", and verified stubs, P1b-32), the client's
   own user and its devices, the UEK secret to open bundles, `isRevokedAbove(deviceId, devSeq)`,
   and `fullResync: boolean`. Output: the applied chain (per epoch: the `epoch` record, state, the
   `EK` / `HK` the client holds), per-record state (`applied`, `pending`, `superseded`, `skipped`,
   `invalid` with reason), warnings `{ code, deviceIds, recordIds }` for W5 (pending after a full
   resync), W9, W10, W14, W15, W16, W20 (flag only), W22, and the skipped role changes.
   `replayKeyring` = genesis pinning (requirement 2) followed by `replayFrom(start, input)`.

   **One copy of the winner rule.** Export `replayFrom(start, input)`, where `start` holds the start
   epoch, its applied `epoch` record (link and opened payload), the state at that epoch and the
   `EK` / `HK` held per epoch, and which applies requirements 3–8 to the transitions into
   `start.epoch + 1` and above, together with the role changes and `key_share`s at `start.epoch`
   (and above) that those transitions cover, and returns the same output shape. P1b-08d starts a from-join joiner's replay with it from the admitted state; no other copy
   of the candidate rule may exist.

2. **Genesis** (§ Genesis): adopt the chain, by parent links, of the `epoch` record with the
   highest `epoch` named as `keyringHead` by the own user's records (devices chaining to its own
   UMK; none above its revocation cutoff), opening those records by trial decryption with the `EK`
   of each held `epoch` record of that epoch that seals to its user. Two named records not on one
   chain → W16. With no such record, pin the first genesis that `validateGenesis` accepts, in `seq`
   order. Every other `epoch = 0` record → ignored, W15. A from-join member's start is P1b-08d's.
3. **Candidates and the winner** (§ Concurrent transitions), per epoch from the pinned genesis:
   candidates are transitions into `e+1` whose parent is the applied `epoch` record of `e`, taken
   in the `seq` order of their `epoch` records: non-admin author at `e` → skipped at once (W10);
   incomplete → holds the decision (pending; W5 only when `fullResync`); complete and invalid
   (`validateTransition`) → skipped (W10); the first complete valid one → applied, final.
   Higher-`seq` candidates → superseded silently (two from one device → also W9). A lower-`seq`
   candidate than the applied one, or a transition whose parent is a held `epoch` record the client
   skipped or superseded → W16, nothing changes.
4. **Complete** = every `dev_seq` of the author device up to the `epoch` record held, every record
   its `seen` covers held (stubs count), parent applied; a stub in its range with no later version
   from its device, or a covered stub on top at `e` from a device of an admin in the state at `e`,
   keeps it pending; it is judged invalid only when complete and held fully as rows (except the
   author check).
5. **Role changes and leaves**: a role change at `e` from an admin of the state at `e` is
   `verified`-pending until a transition into `e+1` is applied; covered → applied through
   `stateAtNext` (or `skipped`); not covered → superseded. A leave changes nothing. Any other
   `membership` record outside a transition → W14. A leave is recognised by the payload P1b-08b
   writes, checked as P1b-08 Open question 1's answer says (a leave or role change that fails that
   check → W14). A covered `key_share`
   from a device of an admin in the state at its epoch is passed to `stateAtNext` as an upgrade
   (its contents are P1b-09's); one from any other device → W10, not passed. A covered role change
   or `key_share` held only as a withdrawn stub adds nothing to the state at `e+1`.
6. **Withdrawals**: a version-2 deletion of a version-1 keyring record, from the same device, held
   over a stub → that stub's transition is never a candidate and the stub's W5 clears; held over a
   row → nothing changes, W22 naming the author device. Any other higher version or deletion of a
   keyring record → W10.
7. Records of a transition not applied, and records under its keys, are `superseded` (counted in
   integrity, never applied). A record no applied key opens at an epoch where the client holds an
   unapplied transition is `superseded`, not `invalid`.
8. **W20 classification**: a record other than an `epoch` record whose `keyringHead` names a held
   `epoch` record of a transition the client skipped or superseded is `superseded` and flags its
   author device (W20 warning with that `epoch` record's id and author). The W20 write block and
   its exits are P1b-08e's. A record naming a pending transition's `epoch` record waits (its state
   stays `pending`) until the decision.
9. The writer's own transition is applied only once it is among the held entries with a `seq`
   (pulled back), by the same rule.

## Acceptance criteria

- [x] A linear chain genesis → add → remove → rotation replays to the same states as P1b-08's
      `stateAtNext` applied in order
- [x] **Server-added member:** a transition (complete, all rows) authored by a non-admin member
      adding a user is skipped with W10 and the user is not in the state; a `membership add`
      outside any transition is W14 and changes nothing
- [x] **Removed member cannot open the new epoch:** replaying as the removed user yields no key for
      the epoch that removed it
- [x] Two valid candidates for `e+1`: the lower `seq` is applied, the other superseded silently,
      and a record under the superseded `EK` is `superseded`; both from one device → W9; the
      applied result does not change when the entries are given in another order
- [x] A candidate with a lower `seq` than the applied one, delivered later → W16, state unchanged; a
      transition built on a skipped parent → W16
- [x] An incomplete lower-`seq` candidate (missing one `dev_seq`; or a stub in its range) holds the
      decision: nothing applied; W5 only with `fullResync`; once completed and valid it is applied
- [x] A non-admin's incomplete candidate is skipped at once and the next one is applied
- [x] A complete, invalid lowest-`seq` candidate is skipped (W10) and the next valid one applied
- [x] Genesis: two own records naming epochs on different chains → W16; a second `epoch = 0`
      record → W15 and ignored; with no own records the first valid genesis by `seq` is pinned
- [x] Withdrawal over a stub: the transition is never a candidate; over a row: W22, applied state
      unchanged
- [x] A role change not covered by the applied rotation is superseded; a covered one is applied; a
      leave changes nothing; a covered `key_share` from a non-admin → W10 and `historyFrom` stays;
      a covered role change held only as a withdrawn stub does not change the state
- [x] A member's ordinary record naming a superseded `epoch` record is `superseded` with a W20
      flag naming its author device; one naming a pending `epoch` record stays `pending`
- [x] `replayFrom` with a start state at epoch 3 applies the epoch-4 winner exactly as
      `replayKeyring` does for the same entries
- [x] New e2e `e2e/keyring-concurrency.test.ts`: Alice and Bob (admins) each write a transition
      into `e+1` with P1b-08b's builders; Carol and a fresh device of Alice both apply the
      lower-`seq` one; the loser's records are superseded at both
- [x] Unit tests for every export, failure paths included
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-08c-keyring-replay.md` passes

## Out of scope

- From-join joiner admission, W17, W21 (P1b-08d); writer rule 5, W5b, W19, the W20 block and its
  exits, W18 re-writes (P1b-08e)
- Server acceptance and tip rules (Phase 3); revocation records (P1b-10)
- `docs/`, `packages/crypto/src/index.ts`, v1 code, `vectors.json`

## Open questions

_None._

## Log

### 2026-12-19 — Claude Opus 5.5 — Planner

Split from P1b-08 (see its Log): replay for a member that replays from genesis.

### 2026-12-19 — Claude Opus 5.5 — Planner (review round 1)

Plan review CHANGES REQUESTED at 28e5069: `replayFrom` with an explicit start state exported for
P1b-08d (blocker 2, one copy of the winner rule); W20 classification moved here from P1b-08e;
non-admin `key_share` → W10 and withdrawn-stub role changes / `key_share`s add nothing;
`max_diff_lines` 600 → 950.

### 2026-12-19 — Claude Opus 5.5 — Planner (review round 2)

Review round 2: `size: L`; `replayFrom` scope stated (transitions into `start.epoch + 1` and
above, with the role changes and `key_share`s at `start.epoch` they cover); leave check refers to
P1b-08 Open question 1.

### 2026-12-21 — Claude Opus 5.5 — Executor

Kept the interrupted draft's structure (271590a); fixed: an own-chain pick still incomplete now
holds the decision (was: lowest-seq rival applied); rival `epoch` records at a `replayFrom` start
were `bad_ciphertext`; `newer_format` read as a wrong key; v2 of an unjudged transition's record
missed W22 / W10; v2 keyring payload without v1 was `applied`; null-parent `epoch` above 0 now W10.
Gate attempt 1: diff size 954 > 950 only. OSS: Matrix state res v2 (Apache-2.0), MLS RFC 9420,
Keybase sigchains (BSD); the spec fixes its own rule, nothing reused. Readings: replay trial-decrypts
rows itself (envelope + author ctx in); an invalid own-chain pick is ignored; own fork W16 keeps the
highest named chain; no purge floors (gap → pending), `hidden` = `pending`; `knownKeys` stands in
for P1b-09 key_shares; `applied` input keeps earlier picks final.

### 2026-12-21 — Orchestrator

Review round 1: CHANGES REQUESTED at 01f4ce3 (picks matched by `record_id` instead of the full
`keyringHead`; 25 surviving mutants). `max_diff_lines` raised 950 → 1400 for the fix and the missing
failure-path tests. Readings 3, 5, 6 and the invalid own-genesis case stay as implemented (visible
outcomes) and are tracked in `tasks/EDGE-CASES.md`.

### 2026-12-21 — Claude Opus 5.5 — Executor (review round 1 fix)

Branch `task/P1b-08c-keyring-replay-fix1` (from 5726e38, `develop` merged in, P1b-10's optional
`revocation` needs no change here). Finding 1: earlier-run picks, own-chain picks, the own genesis
pin and the `replayFrom` start batch are now matched by the whole `keyringHead`
(`recordId:version:hash`); `ReplayInput.applied` is `ReadonlyMap<number, R.KeyringHead>` (P1b-08d
consumes it) and `ownChain` returns heads. Regression tests force the `record_id` collision with a
mocked `uuid`: applied path, own-chain path (own checkpoint stays applied) and the own genesis.
Finding 2: one test per listed check; every listed line was mutated and rerun, all mutants killed
(27, plus the three collision mutants). `classifyAt`'s `garbled` mark was redundant with `finish`'s
(same key, same verdict, no mutant could tell them apart), so it was removed; the garbled test
covers `finish`. Gate attempt 1: PASS (diff 1199). Reviewer: `ReplayResult.records` is still keyed
by `recordId/version`, so two held records with one `record_id` share one verdict slot; decisions
are unaffected (states are kept per row), the collision tests assert on the chain and warnings.
Changing the result key is an API change for P1b-08d — left as is, flag for the orchestrator.
