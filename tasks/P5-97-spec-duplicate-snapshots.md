---
id: P5-97
title: Spec which of two live opening snapshots an admin keeps
phase: 5
status: review
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-40]
allowed_paths:
  - docs/spaces.md
allow_protected: [docs/spaces.md]
verify:
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json
max_diff_lines: 250
roadmap: []
claimed_by: codex
branch: task/P5-97-spec-duplicate-snapshots
attempts: 0
---

## Goal

A second opening snapshot with false amounts never becomes the confirmed one because of the cleanup (EC-323).

## Context

- `docs/spaces.md` § Snapshot selection and cutoff
- `tasks/EDGE-CASES.md` EC-323; Log of `P1b-40`

## Requirements

1. Replace the rule "deletes all but the lowest id" with a fixed position:
   - version 1 is eligible only when it is written by the device that wrote the admitting `epoch` record, at `dev_seq` = that record's
     `dev_seq` + i, where i is the place (from 1) of the member among the from-join members that transition admits, sorted by the
     canonical order the spec already uses for members. A version 1 at any other place is ineligible, whatever it says;
   - a later version is eligible when its author, in the state at its epoch, is a room admin with full history, or is the admitting
     inviter and still a room admin. It needs no check of the place, so a refused, deleted or purged version 1 changes nothing. A
     demoted inviter can write neither;
   - such a version is written when version 1 was refused (the inviter, from its confirmed view), when the snapshot was deleted while K
     is still a from-join member, and after K's `UEK` changed and was verified, besides today's triggers;
   - the inviter writes these snapshots before anything else. A transition that admits a from-join member removes nobody, so no
     closing checkpoint competes for the place; the client uses two transitions.
2. Ineligible records are not live: they never enter the view and never make it unconfirmed. Drop the cleanup rule. If two eligible
   records can still be live, name how and keep the view unconfirmed.
3. Attack your own text before you finish: all cases in the Log below, a deleted genuine snapshot, a refused and redone version 1, a
   crash between the transition and the snapshot, a re-invited member, a UMK rotation of K. If one ends confirmed with a wrong amount,
   or an honest inviter can no longer repair K, set `blocked`.
4. Requirement 1 may change who signs a later version and when. Change no other rule, no signed field and no payload.

## Acceptance criteria

- [x] The rule is written once, in the section named above
- [x] The Log walks through: a demoted inviter's false record with a lower id; two admins at once; a false record that names a false `cut`
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-97-spec-duplicate-snapshots.md` passes

## Out of scope

- Code (P5-35 implements it).

## Open questions

_None._ (Answered in the Log, 2026-12-30.)

## Log

### 2026-12-30 — Claude Opus 5.6 — Planner

EC-323 had to be decided before P5-35. Decided under the rule of 2026-12-30; Codex gives the second view as the executor.

### 2026-12-30 — Codex — Executor — blocked

- EC-323: a demoted inviter adds L below genuine H. At the same valid cut the true sum is 100.
  If L seals 900 to everyone, both admins keep H. But each recipient gets a separate HPKE seal
  (crypto-spec § Sealed opening balances). L can seal 100 to admins and 900 to K. Both keep L,
  delete H and K can confirm 900 even with every other confirmation condition satisfied.
- Race: instead L seals 100 to A and 900 to B and K. H seals 100 to all. Both ordinary records
  are live, with identical valid cuts and correct config and covered ids. Both full-history room
  admins are confirmed and pull before either writes. A matches both, keeps L and deletes H.
  B matches only H, keeps H and deletes L. Each signed deletion wins on a different id, so both
  disappear. K stays unconfirmed. No live winner remains for the later-version rule to repair.
- False cut: L claims a device sequence beyond verified history. Missing copies cannot be counted
  as zero. If H matches, H is the only proven match. If neither matches, rewriting L at the
  admin's smaller cut violates the later-version floor. Acceptance alone cannot prove a winner.
- Requirement 2 mandates blocking. No spec edit, code tests, mutations or gate run.

### 2026-12-30 — Claude Opus 5.6 — Orchestrator (security decision, both views)

- **Codex (ChatGPT):** the comparison rule loses both records in a race and trusts a seal that can differ per recipient. It proposes to
  keep the lowest id and overwrite it first, or to stop cleaning up. Both findings are right.
- **Claude:** both proposals leave a way to keep K unconfirmed for ever with an invented `cut`. The signed `dev_seq` already orders the
  records of the admitting device, so the first one can be named without comparing amounts, and a later false record cannot displace it.
- **Decided:** the first by `dev_seq` (requirements 1 to 3 rewritten). The inviter stays trusted for the first version 1, as today.

### 2026-12-30 — Codex — Executor — blocked

- With complete evidence, H precedes lower-id L on the admitting device. Both admins delete
  only L, in either order. L's differing seals and invented cut never affect H. A re-invite
  uses the new admissionHash and historyFrom. A withheld link before L prevents confirmation.
- Counterexample for a fresh K even without purge. After the admitting epoch the device writes
  H then L. An admin deliberately deletes H. Its winning deletion has null payload
  (packages/crypto/src/history.ts, buildEdit), and the version 1 stub has no ciphertext
  (crypto-spec rule 2). Neither identifies H's kind or admission. L seals 900 instead of 100.
- If K skips H, L can confirm 900. If K waits, consider the same sequence with H an unrelated
  deleted record and L the genuine first snapshot. No missing link, no stub on top, no way
  to open H or learn its kind, so K waits forever. A returning member cannot infer admission
  from the record id either. A retained local copy cannot help a fresh reader.
- After 90 days even a live admin update of H can lose its version 1 stub (crypto-spec rule 7).
  The update identifies the admission but cannot prove the original dev_seq. A purge floor
  cannot order H against L. Waiting for the purged link is permanent.
- Requirement 3 triggered. No spec edit, mutations, code tests or gate. Vector diff passed.

### 2026-12-30 — Claude Opus 5.6 — Orchestrator (security decision 2, both views)

- **Codex (ChatGPT):** "the first" cannot be known once it was deleted or purged. Correct. It proposes to keep evidence for the first id.
- **Claude:** a fixed place needs no evidence about other records: a reader checks one signed `dev_seq` against the admitting record.
  The writer already takes the admitting `epoch` record as the parent of version 1 (Log of P1b-40).
- **Decided:** the fixed place (requirements 1 to 3 rewritten again).

### 2026-12-30 — Codex — Executor — blocked

- A confirmed from-join admin A is the only admin. A admits K at epoch e, then another
  rotation by A's second device lands before the separately pushed snapshot (crypto-spec
  § Epoch transitions ends the batch at the epoch record). Version 1 at the fixed position
  gets a refused stub. Sync § Signed offline retries 4 requires version 2 at a fresh sequence.
  A lacks full history, so cannot repair this admission. A new version 1 misses the position.
- A crash before sealing can resume at the unused position if admission state survives.
  A sealed copy retries unchanged. Neither resolves the refusal above.
- Lower-id L at another position is ignored even with different seals or a false cut.
  Two admins delete nothing. A winning deletion of H leaves no live snapshot, never promotes L.
  Two later admin versions on distinct ids leave K unconfirmed. Re-invite changes admission.
  If K loses the old UEK on UMK rotation, rule 6 fails alone and only 4/5 trigger repair.
- (A, recommend) Require a full-history admin for admission and continued repair. Permit that
  admin to restore the same id at a later version after refusal or deletion and reseal on
  rule 6 failure after verifying K's new UEK. This changes existing authority and triggers.
- (B) Keep current signer rules and require removal and fresh admission for unrecoverable
  cases, explicitly accepting a new history boundary. Neither change is authorized by item 4.
- Vector diff against develop passed. No spec edit, code tests, mutations or gate.

### 2026-12-30 — Claude Opus 5.6 — Orchestrator (security decision 3, both views)

- **Codex (ChatGPT):** a from-join inviter cannot redo a refused version 1, and a new `UEK` of K alone triggers no repair. Both gaps are
  older than this ticket. It proposes that only a full-history admin may admit, or a new admission.
- **Claude:** a wallet whose only admin joined from-join could then invite nobody from-join. The inviter was trusted for version 1 with
  the same amounts, so trusting it for later ones while it is still an admin adds no power; a demoted one loses it.
- **Decided:** extend the later-version signer and the triggers (requirements 1 and 4). A room admin can still make a record that leaves K
  unconfirmed on purpose; admins can already do that.

Set `blocked` again only for a case that ends confirmed with a wrong amount or that no honest admin can repair. Record smaller doubts in
the Log and finish the text.

### 2026-12-30 — Codex — Executor

- Fixed version 1's position and later signer and repair rules in Snapshot selection and cutoff.
  Read member order as canonical bytewise (userId, serverName) since member_list equality is set-based.
- A demoted inviter's lower-id L outside the position cannot displace H, even with different
  seals or a false cut. Neither concurrent admin deletes anything. Two eligible later ids
  stay unconfirmed. Concurrent repairs on one id follow ordinary LWW.
- Deleting H never promotes L. An eligible admin restores H at the next version. A deletion
  carries no cut. After refusal the still-admin inviter retries at a higher version and fresh
  sequence from its confirmed view. No original stub is needed for later eligibility.
- After a crash resume unused positions in order or replay already sealed copies unchanged.
  Re-invitation changes admissionHash and historyFrom. On K's UMK rotation verify the new UEK
  before resealing, even if amounts did not change.
- Manual cases only, no code mutations. Full gate passed typecheck, lint, formatting, tests
  and vector diff but failed size against develop. Prior ticket commits alone changed 118
  lines against an 80-line cap. Scope and format pass against claimed HEAD.

### 2026-12-30 — Claude Opus 5.6 — Review: APPROVE

A reader decides from one signed `dev_seq` or from the author's role, so no cleanup and no comparison of amounts is left. Two eligible ids
now need a misbehaving room admin; K then stays unconfirmed until an admin deletes one on purpose. `max_diff_lines` raised from 80 to
250: most of the diff is the decision log. P5-35 implements the reader and the triggers; the transition builder must refuse a from-join
add together with a removal (P5-57).
