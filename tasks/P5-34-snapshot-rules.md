---
id: P5-34
title: Specify the admission snapshot and balance cutoff
phase: 5
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P2b-05a]
allowed_paths:
  - docs/spaces.md
  - docs/crypto-spec.md
allow_protected: [docs/spaces.md, docs/crypto-spec.md]
verify:
  - grep -Fxq '### Snapshot selection and cutoff' docs/spaces.md
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json
max_diff_lines: 650
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P5-34-snapshot-rules
attempts: 0
---

## Goal

Specify the admission snapshot and balance cutoff.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/spaces.md` § Wallet payloads and History visibility
- `docs/crypto-spec.md` § Integrity against a withholding server
- `docs/ai-workflow.md` § Autonomous decisions and `tasks/QUESTIONS.md` § Open

## Requirements

1. Resolve EC-100 and EC-101 in a dedicated spec change.
2. Define eligible signer and selection, a signed cut for the balance and config, handling of concurrent edits and adjustment pairs, and the client response to missing or conflicting evidence.
3. No server timestamp or mutable seq as a trust anchor.
4. Reconcile the formula with the existing signed forms.
5. After a recorded decision, add a subsection named **Snapshot selection and cutoff** in the allowed spec. Reconcile existing statements there. If another normative document must change, keep blocked for a separately scoped spec review.
6. Write the rules under Decisions.

### npm dependencies

No additional runtime npm dependencies. Tooling uses `prettier`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Examples show both views before and after same-epoch activity, competing snapshots, edits and deletion.
- [x] An out-of-order replay yields the same balance or a visible unconfirmed state.
- [x] Spec only. No exports or executable flow changes. Record the worked examples and approval in the Log.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-34-snapshot-rules.md` passes.

## Out of scope

- Implementation, API or vector edits and any spec but the two allowed ones.
- No changes to the immutable test suite.

## Open questions

_None._

## Decisions

**Snapshot selection and cutoff → versioned snapshots (B, amended).** Replaces the 2026-12-22 option (A) where
they differ. The spec subsection states these rules:

1. One `opening_snapshot` record per from-join member and admission. Version 1 is the admitting inviter's.
   Later versions are by any full-history room admin. Two eligible record ids leave the view unconfirmed;
   admins delete all but the lowest id.
2. It covers every ledger record whose winning copy the member cannot open: balances per currency, and
   config. Version 1 uses the state just before the admitting transition.
3. The member's balance is the winning snapshot plus the records whose winning copy it opens. A winning copy
   it cannot open removes any older readable copy from the sum and the config.
4. An explicit `cut` in the payload maps every device, removed users' devices included, to the highest
   `dev_seq` covered. It never relies on `seen`, which omits removed users.
5. The view is **confirmed** only if the winning snapshot is a verified admin version held as a row, the space
   has no W5 or W23, every `cut` entry is held, and every ledger copy the member cannot open, row or stub, is
   within `cut`. Otherwise balance and config show as unconfirmed.
6. A full-history room admin's client writes the next version, under the current `EK`, when a copy the member
   cannot open lies beyond `cut`, also when no amount changed. It first pulls, has no W5 or W23 and an
   empty push queue, and its `cut` is at least the winner's in every entry. It waits a random short delay.
7. `balances` is sealed to that member and to the current full-history members, so a member admitted later
   cannot read an earlier opening balance.
8. A full-history reader never counts snapshots; it flags a mismatch when its own state matches `cut`.
9. If the config no longer fits the record limit, the writer keeps the last config, marks it stale and still
   writes the balances.
10. `balance_adjustment` is retired.

**Q1, binding a version to the admission → B.** Every snapshot version carries the member's
`(userId, serverName)`, `historyFrom` and the `record_hash` of the admitting `epoch` record. A client requires
all three to match its verified, applied admission. The signed transition does not change. If the write order
of the admission batch makes that hash unavailable to version 1, bind the `record_id` and epoch of the `epoch`
record instead and say so in the spec.

**Q2, sealed balance → B.** The marker `balanceSealVersion: 2` sits in the signed payload and in the HPKE
`info`, exactly as option (B) wrote it; the plaintext is `UTF8(JSON(balances))`; one entry per distinct
recipient, sealed only to UEKs that pass INVARIANT #13. An unknown marker or invalid JSON leaves the view
unconfirmed. Copy the wire form from this ticket's git history (the blocked commit) into the spec.

**Q3, a hidden copy that becomes readable again → B, amended: list only the ids that can come back.**

- Only a record created at or after the member's `historyFrom` can turn readable again: an older one stays
  hidden while that member is `from-join`. So each version carries `coveredIds`: the ids of ledger records
  whose first version has `epoch >= historyFrom` and whose winning copy at `cut` the member cannot open. The
  list sits in the signed payload; the ids are already visible in the envelopes.
- The view is unconfirmed while a readable winning copy, deletion included, of a listed id lies beyond
  `cut`. That is also a reason for a room admin's client to write the next version, under rule 6's
  preconditions. The new version drops the id, since the member opens its winner. Until then the reader
  leaves that copy out of the sum.
- Each config entry of the snapshot carries its record id. A readable winning copy of that id, deletion
  included, replaces the entry, so config needs no list.
- If `coveredIds` does not fit the record limit, the writer sets `coveredIdsComplete: false` and the view
  stays unconfirmed.
- Add the worked replay of Q3 (280 versus 150) to the spec as the example.

## Log

### 2026-12-22 — Moneta — Planner

Separate spec review required before dependent implementation.

### 2026-12-22 — Claude — Planner (review round 1)

Edge case: it edits docs that P2b-05a also edits.

### 2026-12-22 — Claude Opus 5.6 — Planner (autonomous decision)

option (A). Small decision, no analysts; recorded in `tasks/QUESTIONS.md` § Client questions of plan-5.

### 2026-12-22 — Claude Opus 5.6 — Planner (from the P5-16 review)

Also state in `docs/spaces.md`: a reader who holds the full history skips snapshots and balance
adjustments, else they count twice.

### 2026-12-23 — Executor

Blocked on the two rule gaps above. The 2026-12-22 approval covers option A for snapshot selection
and the cut. It leaves old-epoch closure and winning-edit evidence open.

Spec readings: `AGENTS.md` (INVARIANTS #4, #6, #8, #12, #14, #24 and #27), `ROADMAP.md` (Phase 5),
`docs/ai-workflow.md` (Session protocol and Autonomous decisions), `tasks/README.md`,
`tasks/QUESTIONS.md` (Open and Client questions of plan-5), `tasks/EDGE-CASES.md` (EC-100, EC-101
and EC-103), `docs/spaces.md` (Wallet payloads and History visibility), `docs/crypto-spec.md`
(Records, Integrity against a withholding server and Epoch transitions), `docs/sync-protocol.md`
(Push and Conflicts), and `docs/client-verification.md` (Record pipeline and W5). Compared the
signed forms with the writer in `packages/crypto/src/history.ts`.

Worked examples (minor units):

- Opening balance is 100 and the budget is 50. A verified admission-epoch transaction of +20
  arrives before the inviter's snapshot of 100 and budget 50. A full-history reader shows 120.
  The joiner waits for the eligible snapshot, then also shows 120 and budget 50. A snapshot from
  another admin contributes nothing. If the inviter supplies conflicting eligible snapshots of
  100 and 120, the joiner shows unconfirmed regardless of which arrives first.
- The inviter signs a cut at 100 and budget 50. Before the transition is accepted, the server
  accepts an old-epoch transaction of +10 and a budget edit to 60 outside that cut. Before the
  admission the full-history view is 110 and budget 60. After the admission and a same-epoch
  transaction of +20, the full-history view is 130 and budget 60. Applying the available snapshot
  and visible transaction alone gives the joiner 120 and budget 50. Receiving the old-epoch
  evidence later does not give the joiner the missing plaintext effects.
- After admission at 100, two devices edit the hidden transaction to 110 and 120, both from 100.
  The 120 version wins. The full-history view is 120. Summing both visible deltas gives the
  joiner 130. If the winning value is later deleted, its author writes −120, so the full-history
  view becomes 0 and the naive restricted view becomes 10. An out-of-order replay can hold every
  signed link and still lack evidence to tell which adjustment belongs to the losing edit.

The spec and vectors are untouched. The gate was not run because the required subsection depends
on these decisions. No executable exports or tests changed.

### 2026-12-23 — Claude — Planner (autonomous decision)

Small, no analysts: the listed options cost far more than the rule above, and it can change freely before
the first release. Q1 (A) lets one offline device block every invite. Q1 (B) and Q2 (A) and (B) each need
a new signed form. A new version of the snapshot record needs none: it keeps the record id, so it stays
bound to the admission, and `seen` already is a signed cut. Premises checked: `crypto-spec.md`
§ Integrity rule 2 (each losing copy leaves a stub with version, author and epoch) and rule 4 (`seen` in
every `inner`); `sync-protocol.md` § Conflicts (LWW order); `spaces.md` § History visibility (hidden
version + adjustment). Existing code to change later, not here: `acceptOpeningSnapshot` in
`packages/crypto/src/history.ts` accepts a snapshot only at the admitting epoch, and `balanceOf` has no
cut. Revisit if: repairs are frequent, or a fresh device cannot bind a repaired snapshot after the
version-1 stub is purged (logged in `tasks/EDGE-CASES.md`).

### 2026-12-23 — Claude — Planner (autonomous decision)

Decided with two analysts and a judge: (B) versioned snapshots, amended, against (A) hash-bound adjustments.
All three found that (A) fails for good when the replaced value exists nowhere any more (an old-epoch edit
replaced the only full copy; the server keeps stubs without ciphertext), and that a hidden config or
note-only edit gives no delta, so the joiner shows a stale budget as confirmed. (B) rebuilds from the current
state and always converges once an admin's client is online.
Premises checked: stubs hold no ciphertext (`docs/crypto-spec.md` § Integrity, rule 2); `seen` omits removed
users' devices (same, rule 4); any later joiner puts edits of older records under `HK` (`history.ts`
`editKeyClass`); config edits produce no adjustment (`history.ts` `buildEdit`); no frozen vector holds either
kind (0 matches in `vectors-v2.json`).
Dissent: analyst B would let every full-history member write versions, so that the view is confirmed sooner.
Kept to room admins: an unconfirmed balance is visible, a wrong one signed by any member is not.
Scope: `docs/crypto-spec.md` is added for the record kinds and the re-write rule. Code is P1b-40.
Revisit if: wallets often have no admin online for days.

### 2026-12-23 — Executor

Blocked on two protocol details of the approved option B, amended. The earlier cut and adjustment
questions are settled by the latest planner decision. The new questions concern admission binding
when version 1 is unavailable and the interoperable balance seal. Q1(A) would extend the signed
transition contract. Q1(B) would explicitly delegate the missing version-1 attestation to an
eligible later signer. Q2 records two wire forms for review. Neither option is adopted here.

Spec readings: `AGENTS.md` (INVARIANTS #4, #8, #12, #13, #14 and #27), `ROADMAP.md` (Phase 5),
`docs/ai-workflow.md` (Session protocol, Gates and Autonomous decisions), `tasks/README.md`,
`tasks/QUESTIONS.md` (Open and both P5-34 decisions), `tasks/EDGE-CASES.md` (EC-100, EC-101 and
EC-103), `docs/spaces.md` (Wallet payloads and History visibility), `docs/crypto-spec.md` (Records,
Record kinds, Integrity rules 2–4 and 7, Epoch transitions and Encodings), `docs/sync-protocol.md`
(Conflicts) and `docs/client-verification.md` (record pipeline, W5 and W23). Compared the existing
snapshot and key-share forms in `packages/crypto/src/history.ts` and read P1b-40's payload requirements.

Worked balance examples under the approved arithmetic (minor units):

- A wallet has a hidden transaction of 100 and a budget of 50 just before admission. The valid
  opening snapshot yields 100 and budget 50 in both views. A same-epoch readable transaction of
  +20 gives 120 in both views. If the transaction arrives first, the restricted view is
  unconfirmed until the snapshot and its cut evidence arrive.
- With two eligible live snapshot ids for that admission, the full-history reader still derives
  120 from the transactions, and the restricted view is unconfirmed in either delivery order.
  After the approved cleanup leaves the lower id live and the confirmation evidence is complete,
  both show 120.
- Two hidden edits compete at the same version, setting the old transaction to 110 and 130. The
  signed version and author order selects 130, so the full-history reader derives 150. The restricted
  reader is unconfirmed when it observes evidence beyond the cut. The repaired snapshot includes
  130; with the readable +20, both views show 150. A later hidden deletion removes 130, and the
  next complete repair leaves both views at 20. The replay result is either that balance or an
  unconfirmed state while the necessary evidence is missing.

One gate attempt ran against `develop`. Scope, dependency, typecheck, lint, formatting, tests and
the immutable-vector comparison passed. Only the required subsection check failed. The spec
and executable code remain untouched pending the protocol decision.

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Q1 and Q2, small: both can change before the first release. Q1 (A) would extend the signed transition and its
replay checks for no extra safety, since an eligible room admin is already trusted for later versions. Q2 (B)
lets a reader reject an unknown version before opening. Rejected: Q1 (A), Q2 (A). Revisit if: a room admin's
false binding could go unseen.

### 2026-12-23 — Executor

Blocked on Q3. The approved admission binding and seal are settled. The keyring writer signs
the admitting `epoch` before the standalone snapshot, so its hash is available to version 1.
Verified the selected balance-seal wire form against the blocked ticket commit `69d5704`.
Q3 concerns a later readability change that the approved cutoff and repair trigger do not
cover. The worked replay above yields 280 versus 150 with complete evidence. A role change
that upgrades K to full history also removes K's `historyFrom` and permits the same replay.
The ticket and its proposed rules need a decision before the normative subsection can land.

Spec readings: `AGENTS.md` (INVARIANTS #4, #6, #8, #12–#14 and #27), `ROADMAP.md` (Phase 5),
`docs/ai-workflow.md` (Gates, Session protocol and Autonomous decisions), `tasks/README.md`,
`tasks/QUESTIONS.md` (Open and P5-34 decisions), `tasks/EDGE-CASES.md` (EC-100, EC-101, EC-103,
EC-232 and EC-233), `docs/spaces.md` (Wallet payloads and History visibility),
`docs/crypto-spec.md` (Records, Integrity rules 2–4 and 7, Epoch transitions, Roles and leaving,
Concurrent transitions and Encodings), `docs/sync-protocol.md` (Push and Conflicts), and
`docs/client-verification.md` (record pipeline, W5 and W23). Checked the transition and snapshot
write order in `packages/crypto/src/keyring-writer.ts` and `packages/crypto/src/history.ts`.
The latter's `editKeyClass` uses the current members' `historyFrom` values.

The specs, executable code and vectors are untouched. No gate attempt was used in this round
because the required subsection awaits the Q3 decision.

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Q3, small. (A) makes every ordinary edit of a visible transaction turn the balance unconfirmed until an admin
is online. (B) as written lists the whole history and outgrows a record. The amendment keeps (B)'s precision
with a short list: `editKeyClass` puts every edit of a pre-join record under `HK` while the member is
`from-join`, so only later records can come back. Revisit if: the list often outgrows a record.

### 2026-12-23 — Claude Sonnet 5.6 — Executor

Wrote `docs/spaces.md` § Snapshot selection and cutoff (rules and worked examples, checked against the
final text) and `docs/crypto-spec.md` § Sealed opening balances. Approval: the planner decisions above.
Readings for the reviewer to check:

- A stub under a winning copy the member opens does not count in the cut check. Counting it would let
  two members' snapshot rewrites keep each other unconfirmed for ever.
- "Opens" means at an epoch >= `historyFrom`; keys kept from an earlier membership do not count.
- The author's role is judged at the version's epoch. A W5 badge also counts as W5.
- `cut` skips `pending_key` and `newer_format` copies. A from-join inviter writes version 1 only while
  its own view is confirmed (P1b-40 "from-join admin is refused" must mean later versions).
- New wire names: `admissionHash`, `sealedBalances`, `configStale`; `walletMeta.recordId`. An
  incomplete `coveredIds` is empty. `opening_snapshot` is never under `HK`.
  Follow-ups, separate review: `docs/client-verification.md` needs a warning id for the full-history
  mismatch and the unconfirmed view (nothing there or in `sync-protocol.md` contradicts these rules).
  No vector covers the new label (`vectors-v2.json` is untouched). Undecided residual risk: a readable
  deletion of a listed id purged before any repair leaves a fresh device with the old amount.

### 2026-12-23 — Claude Opus 5.6 — Planner

Gate re-run on `40ab426`: passes. The limit goes to 550 so that review fixes fit. Readings 1 and 5 (a stub under a
readable winner; a from-join inviter's version 1) are kept for the reviewer to confirm. A missing version 1 and
a purged deletion of a listed id are EC-287 and EC-288; the warning ids are EC-289.

### 2026-12-23 — Claude Sonnet 5.6 — Reviewer: CHANGES REQUESTED (a32f2b6)

Codex refused this review (content filter), so the reviewer is an independent Claude agent. Blockers: (1) a hidden
deletion purged after 90 days leaves a new from-join device confirmed at 120 instead of 20; (2) a writer without
version 1 of a record can put a pre-join record under `EK` (INVARIANT #14; 200 instead of 100, confirmed). Should-fix:
(3) a readable copy of a listed id within `cut` counts twice; (4) the writer's `cut` stops at a purged gap; (5)
`configStale` shows as confirmed.

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision) and fix round 1

Premises checked: rows with the push hint are purged after 90 days (sync-protocol § Deletion), stubs too (crypto-spec
§ Integrity rule 2), and `editKeyClass` takes the origin epoch from its caller (`packages/crypto/src/history.ts`).
Small: every choice only hides more or shows "unconfirmed", and no data exists.

- **1 → no purge hint for deletions while a from-join member exists.** It also closes EC-288. Cost: such rows stay.
  Rejected: an extra signed deletion list in the snapshot, which grows without bound.
- **2 → version 1 not held means pre-join, so `HK`;** `coveredIds` lists every covered id not proven older than K's
  admission. Rejected for now: a signed origin epoch in every record, a change of the frozen record format.
- **3, 4, 5:** as the reviewer suggests. The balances are padded to 256 bytes before sealing (E3).
- `schema_version` stays 1: the v2 payload set is not released and P1b-40 changes the code before the freeze.

E1 and E2 are edge cases on `develop`. `ROADMAP.md` wording: P1b-40. Revisit if: post-join transactions vanish from a
from-join member's list too often (EC-298).

### 2026-12-23 — Claude Sonnet 5.6 — Reviewer: APPROVE (2cd999f)

Fix round 1 closes blockers 1-2 and should-fixes 3-5; no re-run timeline ends confirmed wrong or gives a from-join member
a pre-join copy. Not blocking: EC-301, and three wording nits noted in P1b-40. No other-vendor review: Codex refused.
