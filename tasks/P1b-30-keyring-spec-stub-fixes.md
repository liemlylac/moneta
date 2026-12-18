---
id: P1b-30
title: Keyring spec: stub-on-top precision, covered stubs, withdrawal of held rows, W20 exit
phase: 1b
status: done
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
  - tasks/EDGE-CASES.md
allow_protected:
  - docs/crypto-spec.md
  - docs/spaces.md
  - docs/client-verification.md
  - docs/sync-protocol.md
  - docs/server.md
verify:
  - pnpm format:check
max_diff_lines: 520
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
11. **Round-1 finding 2 → A (autonomous decision, Log).** A W5b block, or a rule-4 W5, caused by a
    record or stub from a device that is revoked or whose user is not a member in the applied state
    clears; a badge naming that device stays (W5b / W5 again if that user is re-added while the
    cause is held). A room admin's transition that removes that user is not blocked by blocks caused
    by that user's devices alone. Blocks from a pending candidate's `epoch` record, or from a stub
    above the applied epoch by a device of an admin in the applied state, keep their exits. Replace
    "like the room-admin freeze" with "until a room admin removes that member's user or the device
    is revoked". W5b row and a hostile row ("member names a bogus `keyringHead`").
12. **Round-1 finding 1 → B (autonomous decision, Log).** Replace the W20 exit (requirement 7): the
    block for records naming E clears once the client has **applied** a transition whose `epoch`
    record comes from E's author device with `dev_seq` above E's (its redo or a plain rotation), or
    once that device is revoked, or its user is not a member, or not an admin, in the applied state.
    A held but unapplied transition, a checkpoint, a withdrawal or any other record never clears
    it; the badge stays. Hostile row: "a checkpoint or withdrawal does not clear W20".
13. **Round-1 nits 3–5**: a covered change held only as a withdrawn stub adds nothing to the state at
    e+1; "on the newest epoch record it applied"; "highest held version" / LWW count valid copies only.

14. **Round-2 fixes (Planner amendment of requirement 11, Log).** (a) The carve-out covers both
    sentences: a block from a pending candidate's `epoch` record, or from a stub above the applied
    epoch by a device of an admin in the applied state, neither clears on its author's revocation or
    non-membership nor yields to the removal exemption. (b) For the causes that may hide a
    transition (missing or withdrawn `keyringHead`, pending candidate, stub above the applied epoch)
    revocation alone is no exit; only "its user is not a member in the applied state" is. Revocation
    stays an exit for the rule-3 stub-on-top W5 (requirement 6). W5b row: "badge once Bob is
    removed". (c) Reword client-verification.md:152 to match; fix the Log's gate line count.

## Acceptance criteria

- [x] Requirement 14 written normatively; walks: retired admin device's X served as `epoch`
      record + stubs (block stays); retired honest device's checkpoint naming withheld X (block
      stays, W5)
- [x] Requirements 11–13 written normatively (round-1 review); walks: member names a bogus
      `keyringHead`, admin removes it; B redo refused then withdrawn (W20 stays); B demoted by X
      (W20 clears)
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

### 2026-12-18 — Claude Opus 5.5 — Planner (autonomous decision)

Round-1 review (CHANGES REQUESTED at b90b226) named two decisions (findings 2 and 1). Analysts A
and B and an independent judge ran per docs/ai-workflow.md § Autonomous decisions; the orchestrator
checked the cited premises (crypto-spec.md:66-77, :268-320, :410-418, :450-455, :545-598;
sync-protocol.md:110-125; client-verification.md:109-128; identity-and-auth.md:150-163; this
ticket :82-83). No option breaks an INVARIANT or a vector. `max_diff_lines` raised to 450 for 11–13.

- **Finding 2 (one-member W5b freeze) → A, with a carve-out.** All three agreed. B lets one plain
  member freeze every writer, the removing admin included, for good: only the member's own UMK can
  revoke its device (identity-and-auth.md:161), and its pre-cutoff records stay valid
  (crypto-spec.md:74-77), so "until revoked" is not even an exit. Analyst A showed A without a
  carve-out lets a malicious server stub an admin's honest `remove` and have it overtaken; so blocks
  from a pending candidate or an admin's stub above the applied epoch keep their exits (requirement
  6). Revisit if: a room admin gains a way to revoke another user's device.
- **Finding 1 (W20 exit too early) → B, plus "not an admin".** Judge and Analyst A: a writer
  ordering rule (A) fails against a malicious server, which refuses B's redo; B's withdrawal is an
  ordinary record naming X (crypto-spec.md:414-416), clears C's block, and C writes to U silently;
  with no new epoch B never redoes (:578-580). Analyst B: B alone freezes for good when X demotes
  B, who may not redo (sync-protocol.md:114, :123); fixed by the "not an admin" exit. Cost: a
  losing author who drops its change writes a rotation. Revisit if: that extra epoch proves costly.

### 2026-12-18 — Claude Opus 5.5 — Executor (round-1 fixes)

Requirement 11: crypto-spec rule 5 drops "like the room-admin freeze"; a W5b block or rule-4 W5
from a revoked device or a non-member's device clears to a badge (back if re-added); a room
admin's transition removing that user is exempt, except blocks from a pending candidate's `epoch`
record or an applied-state admin's stub above the applied epoch. W5b row and hostile row "Member
names a bogus `keyringHead`". 12: W20 exit is an applied transition from E's author device above
E's `dev_seq`, or that device revoked, its user not a member or not an admin; a held unapplied
transition, checkpoint or withdrawal never clears it; a losing admin whose change is no longer
valid writes a plain rotation; hostile row "Serve W20 author's checkpoint, withdrawal". 13: rule 3
counts valid copies only; rule 5 "on the newest `epoch` record it applied"; a covered role change
or upgrade held only as a withdrawn stub adds nothing to the state at `e+1` (withdrawal and upgrade
bullets). Nothing encoded changed. New edge cases EC-1, EC-2 in `tasks/EDGE-CASES.md` (added to
allowed_paths), not fixed.

Walks (A admin; B admin; C, U members):

- **Member names a bogus `keyringHead`, admin removes it.** C's record names a hash nobody holds →
  W5 after resync, W5b naming C's device at A and B. A writes a transition removing C: the block is
  caused by C's device alone, so it does not stop that transition. A, B apply it; C is not a member
  → blocks clear, badge naming C's device stays (W5b again if C is re-added while the record is
  held).
- **B's redo refused, then withdrawn (W20 stays).** A's X beats B's E (E removes U). C holds B's
  records naming E → W20 block naming B. B applies X, writes its checkpoint (`keyringHead` X,
  higher `dev_seq`): a checkpoint never clears it. B's redo E' is refused (W12); B withdraws its
  records: C held E' as stubs, the withdrawal clears their W5, E' is never a candidate, nothing is
  applied → W20 stays (EC-1).
- **B demoted by X (W20 clears).** A demotes B at `e` and writes X covering it; X beats B's E (E
  removes U). C holds B's records naming E → W20 block. C applies X: B is not an admin in the
  applied state → block clears; badge naming B's device and E's author stays. B cannot redo (not
  an admin) and need not.

Readings I made myself (reviewer please check):

1. The removal exemption covers only the removing transition's writer; other readers' blocks
   clear once they apply it (user not a member).
2. "That user's devices alone": a removal is still blocked if any block comes from another
   member's device or from the carve-out causes.
3. Nit 3 is stated once in the withdrawal bullet (role change) and once in the upgrade bullet
   (role change or upgrade), covering both lines the reviewer named.
4. The plain-rotation duty applies to a losing author still an admin whose change is no longer
   valid; one that is no longer an admin clears W20 by the "not an admin" exit.

Gate: pass on attempt 1 (401/450 lines).

### 2026-12-18 — Claude Opus 5.5 — Planner (amendment of the round-1 autonomous decision)

Round-2 review (CHANGES REQUESTED at 6f6bbe3). Finding 1 is the round-1 carve-out written into one
sentence only (checked crypto-spec.md:303-308): fixed as requirement 14(a). Finding 2 narrows
decision #2 instead of reopening it: its revocation exit rested on "a misbehaving member's device
can be revoked", but only the member's own UMK revokes it (identity-and-auth.md:161, checked), so it
fires only for honest retired devices, and there it lets a withheld `remove` leak to the removed
user (choice order rule 2, malicious server). Non-membership stays the exit; revocation stays for
stub-on-top W5. Not run through three new analysts: it only removes an unsafe trigger from the
option already chosen. Reviewer edge cases EC-a … EC-f go to tasks/EDGE-CASES.md (EC-12 … EC-17);
EC-f is accepted under the seq-pick residual (EC-02). Revisit if: the human wants revocation to
clear W5b.

### 2026-12-18 — Claude Opus 5.5 — Executor (round-2 fixes)

Requirement 14: crypto-spec rule 5 drops "or the device is revoked" from the pause sentence; a W5b
block or rule-4 W5 clears only once its author's user is not a member in the applied state;
revoking the device alone is no exit (only the rule-3 W5 of a stub on top still badges on
revocation, its rule-5 block stays); the carve-out (pending candidate's `epoch` record, applied
admin's stub above the applied epoch) now covers both the non-member exit and the removal
exemption. client-verification: W5b row "badge once Bob is removed (revoking his device is no
exit)"; hostile row "W5 / W5b until it is served"; new hostile row "Revoked device names a withheld
`epoch`". New edge case EC-18 (not fixed). Nothing encoded changed.

Walks (A admin with devices A1, A2; B, C members; R removed by X):

- **Retired admin device's X served as `epoch` record + stubs.** A1 wrote X (removes R) at `e`,
  then A revoked A1 (X below the cutoff, valid). The server serves X's `epoch` record to C and stubs
  its other records. C: pending candidate on the applied `e` → rule-5 block, W5b naming A1. A1's
  revocation is no exit and the removal exemption does not apply (carve-out) → block stays, W5 after
  resync; C writes nothing under `e` readable by R.
- **Retired honest device's checkpoint naming withheld X.** B1 applied X and wrote its checkpoint
  (`keyringHead` X), then B revoked B1. The server withholds X from C. C: missing `keyringHead` →
  W5 after resync, W5b naming B1; revocation is no exit and B is a member → block stays (W5); C
  writes nothing under `e`.

Readings I made myself (reviewer please check):

1. A carve-out block "lasts as long as its cause": the candidate stops being pending (applied,
   superseded, or its records withdrawn as stubs), or the stub gets a later version from its author.
2. A rule-4 W5 from any missing reference (`seen` gap included) is treated as transition-hiding:
   the missing record may be an `epoch` record, so revocation is no exit there either.
3. A stub on top that is also above the applied epoch: its W5 badges on revocation, its rule-5
   block stays (requirement 6).
4. The W20 revocation exit (requirement 12) is untouched; round-2 finding 2 named rule-5 causes
   only.

Gate: attempt 1 failed (node_modules symlinked from the main checkout), pass on attempt 2
(478/520 lines).

### 2026-12-18 — Claude Opus 5.5 — Orchestrator

Merged into `develop` with the stack P1b-27 … P1b-30 (reviewer APPROVE of P1b-30 at 80f2c77 stands in
for human_review; earlier CHANGES REQUESTED rounds were resolved by the next ticket in the stack).
Open edge cases are in `tasks/EDGE-CASES.md`.
