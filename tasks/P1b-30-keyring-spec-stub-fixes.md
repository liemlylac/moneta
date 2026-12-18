---
id: P1b-30
title: Keyring spec: stub-on-top precision, covered stubs, withdrawal of held rows, W20 exit
phase: 1b
status: in-progress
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
attempts: 0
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

- [ ] Requirements 1–9 written normatively, consistent across all five docs
- [ ] The Log walks, each ending in the named warning (or none) with the right party named:
      honest LWW loser; old v1 stub under another device's v2; offline member's refused edit then
      the admin removes that member; server withholds the remove (gap) but serves the `epoch` record;
      server serves X as rows to C and tells A "refused" (A withdraws, redoes); W20 cleared by E's
      author moving; W20 cleared by E's author being removed
- [ ] No byte encoding, label, AAD, payload field or test vector changed
- [ ] `GATE_BASE=task/P1b-29-keyring-spec-stub-detection scripts/ai/gate.sh tasks/P1b-30-keyring-spec-stub-fixes.md`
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
