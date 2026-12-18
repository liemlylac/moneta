---
id: P1b-30
title: Keyring spec: stub-on-top precision, covered stubs, withdrawal of held rows, W20 exit
phase: 1b
status: review
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-01]
allowed_paths:
  - docs/crypto-spec.md
  - docs/spaces.md
  - docs/client-verification.md
  - docs/sync-protocol.md
  - docs/server.md
  - tasks/P1b-30-keyring-spec-stub-fixes.md
  - tasks/QUESTIONS.md
allow_protected:
  - docs/crypto-spec.md
  - docs/spaces.md
  - docs/client-verification.md
  - docs/sync-protocol.md
  - docs/server.md
verify:
  - pnpm format:check
max_diff_lines: 350
roadmap: []
claimed_by: Claude Opus 5.5
branch: task/P1b-30-keyring-spec-stub-fixes
attempts: 2
---

## Goal

Fix P1b-29's round-1 review findings, split out because P1b-29 has 10 diff lines left. After this
ticket an honest LWW loser, an honest refused edit followed by a removal, and a withheld remove no
longer end in a false or missing warning, and every write block has a stated exit.

**Stacked on P1b-29** (on P1b-28, on P1b-27). The branch is cut from
`task/P1b-29-keyring-spec-stub-detection` at 20a8b2b. Run the gate with
`GATE_BASE=task/P1b-29-keyring-spec-stub-detection`. The four merge together, in order. P1b-29's
round-1 CHANGES REQUESTED is resolved by this ticket.

## Context

- `AGENTS.md` — INVARIANTS (esp. #1, #10, #13, #27)
- `tasks/P1b-29-keyring-spec-stub-detection.md` (whole Log, esp. the autonomous decision entry),
  `tasks/P1b-28-keyring-spec-round4.md`, `tasks/P1b-27-keyring-rules-spec.md`
- Round-1 review: `/Users/thanhliem/sources/liemlylac/moneta/.git/moneta-ai-reviews/P1b-29.md`
  (head 836c2be) — read every finding
- `docs/crypto-spec.md` § Integrity rules 2–8, § Keyring and epochs (withdrawal, Complete,
  Concurrent transitions, W20), `docs/client-verification.md` warning table and hostile rows,
  `docs/sync-protocol.md` § Push

## Requirements

1. **Finding 1 (stub on top).** A record is incomplete iff the LWW winner among the copies at its
   highest held version is a stub with no later version from that stub's device. An honest LWW
   loser's stub, or an old v1 stub under another device's v2, never raises W5. Update crypto-spec
   rule 3, sync-protocol and client-verification consistently.
2. **Finding 2 (covered stub keeps transitions pending forever).** A covered stub keeps a transition
   pending only if it is at the transition's parent epoch `e` and from a device of an admin in the
   state at `e`; any other covered stub on top is space-level W5 (or the finding-6 badge) only. The
   range clause applies only to stubs with no later version from their device.
3. **Finding 3 → A (autonomous decision, P1b-29 Log).** Withdrawal acts only on a version-1 keyring
   record the reader holds as a stub (clears that stub's W5; its transition is never a candidate).
   A withdrawal of a record the reader holds as a row changes nothing (candidacy, state, applied
   branch) and raises one new banner (next free W code), no write block, naming the author device
   and the server. Say that a withdrawn covered role change matters only through its transition's
   candidacy. Drop "withdrawal" from the W16 row.
4. **Finding 4 (withheld remove, epoch record served).** Writer rule 5 also blocks while the client
   holds a pending candidate's `epoch` record on its applied parent (at minimum when its `sealed`
   lacks a user of the applied state). Fix the hostile row at client-verification.md:161.
5. **Finding 5.** Extend W5b to every new write block: missing `keyringHead`, a pending or withdrawn
   `epoch` record, a stub at a newer epoch — each naming the record's or stub's author device. State
   the D-2 residual: any member device can pause writes (visible, named).
6. **Finding 6 → A.** A stub on top whose author device is revoked, or whose user is not a member in
   the applied state, shows a badge naming that device instead of W5 (back to W5 if re-added). A
   writer's floor never passes a stub on top whose author can still write; a reader ignores a held
   floor that does. A client that held such a stub keeps its badge after purge; a fresh client
   derives nothing from a purged stub (a gap above the floor is W5). The rule-5 block for a stub
   above the applied epoch is unchanged.
7. **Finding 7 → A.** The W20 write block for `epoch` record E clears for every record naming E once
   the client holds a verified record from E's author device with `dev_seq` above E's whose
   `keyringHead` names an `epoch` record the client applied, or once that device is revoked or its
   user is not a member in the applied state. The badge stays. W20 names E's author.
8. **Finding 8.** W21: add "or your server has not delivered it".
9. **Nit 9.** crypto-spec.md:273-274 "version-1 stubs included"; :475 vs :530 "except the author
   check" — make them consistent.
10. Do not change any byte encoding, KDF label, AAD field, payload field or vector file.

## Acceptance criteria

- [x] Requirements 1–9 written normatively, consistent across all five docs
- [x] The Log walks, each ending in the named warning (or none) with the right party named:
      honest LWW loser; old v1 stub under another device's v2; offline member's refused edit then
      the admin removes that member; server withholds the remove (gap) but serves the `epoch` record;
      server serves X as rows to C and tells A "refused" (A withdraws, redoes); W20 cleared by E's
      author moving; W20 cleared by E's author being removed
- [x] No byte encoding, label, AAD, payload field or test vector changed
- [x] `GATE_BASE=task/P1b-29-keyring-spec-stub-detection scripts/ai/gate.sh tasks/P1b-30-keyring-spec-stub-fixes.md`
      passes

## Out of scope

P1b-27 Open questions 1 and 4; AGENTS.md; `docs/architecture.md` threat model; code under
`packages/`.

## Open questions

## Log

### 2026-12-18 — Claude Opus 5.5 — Planner

Split from P1b-29 after its round-1 review (CHANGES REQUESTED at 836c2be, 10 diff lines left).
Decisions for findings 3, 6 and 7 were made by the autonomous protocol (P1b-29 Log, 20a8b2b);
findings 1, 2, 4, 5, 8 and nit 9 follow the reviewer's suggested fixes.

### 2026-12-18 — Claude Opus 5.5 — Executor

Requirement 1: crypto-spec rule 3 defines **on top** (LWW winner among held copies at the highest
held version, version-1 stubs included); sync-protocol § Push points to it. 2: § Complete, range
stubs only with no later version; covered stubs only at `e` from an admin's device; others
space-level W5. 3: withdrawal acts only on held stubs; on a held row → new W22 (device and server),
no block; W16 row drops it. 4: rule 5 blocks on a pending candidate's `epoch` record on the applied
parent; hostile row "pending, W5, W5b". 5: W5b covers every record/stub block, names its author
device; D-2-like residual in rule 5. 6: rule 3 badge, rule 7 floors and purge. 7: W20 exit, names
E's author. 8: W21 wording. 9: "version-1 stubs included"; "Except the author check". Nothing
encoded changed; spaces.md and server.md needed no change.

Walks (A, B admins; C member; R removed):

- **Honest LWW loser.** A's and B's r v2; A's wins, B's is a stub: winner at v2 is a row → none.
- **Old v1 stub under another device's v2.** B's v1 stub, A's v2 row: highest held is v2, a row →
  none.
- **Refused edit, then removal.** C's refused v3 is on top → W5 naming C's device. A removes C into
  e+1; the stub is covered but C is no admin → not pending; A applies; C not a member → badge naming
  C's device.
- **Withheld remove, `epoch` served.** A's remove of R withheld (gap), its `epoch` record held →
  pending candidate on the applied parent → rule 5 block, W5b naming A's device; W5 after resync.
  Nothing written under `e` after it.
- **X as rows to C, "refused" to A.** A withdraws X, redoes X'. C: withdrawals of held rows → W22
  naming A's device and the server, X stays applied; X' superseded (also W9 on A's device, two
  transitions into e+1). A: C's records naming withdrawn X → W5b naming C's device, then W5.
- **W20 cleared by E's author moving.** B's E lost to A's X; B's record naming E blocks C (E drops
  a member) and flags B's device. B applies X, writes a record (higher `dev_seq`, `keyringHead` X)
  → block clears; badge on B's device, naming B as E's author, stays.
- **W20 cleared by E's author removed.** An admin removes B (or B's device is revoked); once
  applied, B is not a member → block clears; badge stays.

Readings I made myself (reviewer please check):

1. "On top" is decided at the highest held version only; a stub under a later version never counts,
   so the requirement's "no later version from that stub's device" is implied there and is written
   only for range stubs (§ Complete), where a v2 withdrawal follows a v1 stub.
2. "A withdrawn covered role change matters only through its transition's candidacy" read as: a stub
   holder never opens it, so it holds a covering transition pending (finding 2 clause) until
   withdrawn and never changes the state; a row holder's state keeps it (W22).
3. Every rule-5 block also stops writing transitions, so in the last walk the removal comes from an
   admin client without B's record naming E, or by revocation; otherwise the accepted residual
   (E's author never moves) applies.
4. W5b names the referencing record's author for a missing `keyringHead` (the missing one's author
   is unknown), the `epoch` record's author for a pending candidate, the stub's author for a stub.
5. W9 on the honest author in the X/X' walk is existing behaviour; W22 explains it.

Gate: attempts 1 and 2 failed (no node_modules in the worktree; prettier renumbered this Log),
pass on attempt 3 (247/350 lines).
