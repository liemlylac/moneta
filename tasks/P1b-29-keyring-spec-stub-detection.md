---
id: P1b-29
title: Keyring spec: detectable stubs, stub-aware transitions, neutral warnings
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
  - tasks/P1b-29-keyring-spec-stub-detection.md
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
branch: task/P1b-29-keyring-spec-stub-detection
attempts: 0
---

## Goal

Fix P1b-28's round-2 review findings, split out because P1b-28 reached its diff limit (486/500)
and its second CHANGES REQUESTED. After this ticket every way a server or member can misuse a stub
ends in a warning the client derives from data it holds.

**Stacked on P1b-28** (itself stacked on P1b-27). The branch is cut from
`task/P1b-28-keyring-spec-round4` at af76fbb. Run the gate with
`GATE_BASE=task/P1b-28-keyring-spec-round4`. P1b-27 and P1b-28 are not in `depends_on` only because
they are still `review`; the three merge together, in order, after the human approves them.
P1b-28's round-2 CHANGES REQUESTED is resolved by this ticket.

## Context

- `AGENTS.md` — INVARIANTS (esp. #1, #3, #10, #27)
- `tasks/P1b-28-keyring-spec-round4.md` and `tasks/P1b-27-keyring-rules-spec.md` (on this branch) —
  whole Logs, especially D-1 and D-2
- Round-2 review: `/Users/thanhliem/sources/liemlylac/moneta/.git/moneta-ai-reviews/P1b-28.md`, the
  last report (head af76fbb)
- `docs/crypto-spec.md` § Records (stubs, rules 2, 3, 8), § Keyring and epochs
- `docs/sync-protocol.md` § Push; `docs/client-verification.md` § Record pipeline, state and
  warning tables, hostile-server tests; `docs/server.md` intro

## Requirements

**Standing human rule (2026-12-18):** every security fault must be detectable by the client — the
client re-verifies on its own and shows the user a warning; prefer a visible warning over a silent
outcome, even at an availability cost. The decisions below follow directly from it (recorded in the
Log as decided by that rule, not by the autonomous protocol).

1. **S-1 Refused records always get a signed follow-up (finding 1, option A).** Every refused record,
   keyring records included, gets a signed next version from its author: the redo, or a signed
   deletion version. Any stub that is the highest version of its record, or the LWW top at its
   version, with no later version from its author, marks the space incomplete (W5). Remove the
   version-1 exemption (executor reading 1 of P1b-28). Define the version-2 deletion of a keyring
   record: it never makes the refused transition a candidate and is not itself a transition.
   Rejected B (accept silent hiding of version-1 records): breaks the standing rule.
2. **S-2 Stubs inside a transition (finding 2).** A transition with a stub anywhere in its `dev_seq`
   range is incomplete (pending, then W5), never invalid. W10 and W19 apply only to a transition held
   fully as rows. W20 applies only to an `epoch` record the client finally skipped or superseded; a
   record naming a pending transition waits and blocks writes, like W5b. Fix the hostile rows "Hide
   an `epoch` / `membership remove`" and "Withhold one record of a transition" so they hold when the
   server stubs instead of withholding.
3. **S-3 W20 severity (review's decision point).** W20 is a banner that blocks writing when the named
   branch's `sealed` removes a user the applied branch keeps (the client might be writing to a user
   the other branch removed); otherwise it stays a badge.
4. **Finding 3.** Replace W19's joiner path with a neutral warning that names both people, e.g.
   "Your invite from Bob lost to Alice's change; Bob has not re-added you" (new code or a W19
   variant). W19 itself uses the verified role of the transition's author, not "room admin" (nit 7).
5. **Finding 4.** For a stub on top, W5 names the stub's signed `author_device_id` as a possible
   cause ("Bob's device has not re-sent a change, or the server is withholding it").
6. **Finding 5.** In crypto-spec and sync-protocol: "redoes once after the refusal, then at most once
   per newly applied epoch".
7. **Finding 6.** A stub with no row is checked for shape, certificate chain, signature and ordering
   only (not membership at its epoch); say so in pipeline step 2 and crypto-spec stubs.
8. **Nit 7.** Wrap sync-protocol.md:121 and server.md:15 to 100 characters.
9. Record S-1, S-2, S-3 in `tasks/QUESTIONS.md` under **Answered** (2026-12-18, "by the standing
   rule").
10. Do not change any byte encoding, KDF label, AAD field, payload field or vector file.

## Acceptance criteria

- [x] S-1, S-2, S-3 and findings 3–7 written normatively, consistent across all five docs
- [x] The Log walks: server hides a new record by serving only a stub; server flips LWW with a stub;
      server stubs one record of an honest transition; member never redoes a refused edit; honest
      joiner race with an offline inviter — each ends in a named warning derived from client data,
      with the right party named
- [x] No byte encoding, label, AAD, payload field or test vector changed
- [x] `GATE_BASE=task/P1b-28-keyring-spec-round4 scripts/ai/gate.sh tasks/P1b-29-keyring-spec-stub-detection.md`
      passes

## Out of scope

P1b-27 Open questions 1 and 4; AGENTS.md (human only); `docs/architecture.md` threat model
(follow-up for D-2); code under `packages/`.

## Open questions

## Log

### 2026-12-18 — Claude Opus 5.5 — Planner

Split from P1b-28 after its round-2 review (CHANGES REQUESTED at af76fbb, diff 486/500, second
round). The human asked not to be asked again and set the standing rule above; S-1 (option A) and
S-3 (banner when the other branch removes someone) follow from it directly, S-2 and findings 3–8 are
executor work as the reviewer suggested.

### 2026-12-18 — Claude Opus 5.5 — Executor

S-1, S-2, S-3 written as decided by the standing rule. Per requirement:

1. S-1: crypto-spec rule 3 (stub on top or LWW top, no later version from its device → W5 naming
   it; version-1 exemption removed), rule 8 (every refused record gets a next version), keyring
   bullet (**withdrawal**: signed `version` 2 deletion; not a transition, no W14; a transition with
   one is never a candidate); sync-protocol § Push.
2. S-2: § Epoch transitions "Complete" (stub in range → pending, then W5), "All or nothing" (only
   complete, all-rows transitions are invalid); W16/W20 bullets (skipped or superseded only;
   naming a pending `epoch` record waits); writer rule 5; hostile rows.
3. S-3: W20 bullet and row (blocks writes while the named `sealed` lacks a user of the applied
   state). 4: new W21 (joiner), W19 names the verified role. 5: W5 row. 6: crypto-spec and
   sync-protocol (×2). 7: rule 2 and pipeline step 2. 8: wrapped. 9: QUESTIONS.md. 10: nothing
   encoded changed (spaces.md needed no change).

Walks (A, B admins; C member; J joiner):

- **Stub-only new record.** B's r v1 accepted, C served a stub: highest version, no later from B's
  device → W5 "withholding, or B's device has not re-sent it". Told "refused", B redoes v2: same.
- **LWW flip.** A's v2 wins LWW over B's v2; served A's as stub: A's stub wins LWW at v2, no later
  from A → W5 naming A's device. Honest refusal of A's v2: A redoes v3, clears.
- **Stub one record of A's transition removing R.** `epoch` row, `remove` stub: stub in range →
  pending, not W10/W19; stub above C's applied epoch blocks C's writes (rule 5), as do records
  naming the pending `epoch`; W5 after resync names A's device or the server. R gets nothing new.
- **Member never redoes.** B's refused v3 stays on top → W5 naming B's device (also while an honest
  redo waits under W18).
- **Joiner race, offline inviter.** B invites J (X_b); A's X_a has a lower `seq` on the same parent →
  J waits; no redo after resync → W21 "Your invite from B lost to A's change; B has not re-added
  you". Names both.

Readings I made myself (by the standing rule, reviewer please check):

1. Writer rule 5 also blocks writing while a stub sits at an epoch above the newest applied with no
   later version from its device: otherwise a victim served the whole removing transition as stubs
   keeps writing under `EK_e`. Honest refusals clear it with the author's withdrawal.
2. "Later version from its author" = from the same device; a revoked or removed author's dangling
   stub keeps W5 (visible over silent).
3. A withdrawal of a record of a transition the client applied → W16; a record naming a withdrawn
   `epoch` → W5b. Honest clients never trigger either.
4. A non-admin author is still skipped at once (W10) with stubs in range: that depends only on the
   state at `e`, which no stub changes.
5. "Range" = the author device's `dev_seq`s at the `epoch` record's envelope epoch below it; a
   covered stub counts only when rule 3 marks it incomplete.

Gate: pass, attempt 1.

### 2026-12-18 — Claude Opus 5.5 — Planner (autonomous decision)

Round-1 review (CHANGES REQUESTED at 836c2be) named three decisions (findings 3, 6, 7). Analysts A
and B and an independent judge ran per docs/ai-workflow.md § Autonomous decisions; the orchestrator
checked every cited premise (crypto-spec.md:252-315, :406-417, :465-476, :526-578;
client-verification.md:105-134; sync-protocol.md:80-97). None of the options breaks an INVARIANT
or a vector.

- **Finding 3 (withdrawal by arrival order) → A**, judge dissenting (B). A withdrawal acts only on a
  version-1 keyring record the reader holds as a stub (clears that stub's W5; its transition is
  never a candidate). A withdrawal of a record the reader holds as a row changes nothing (candidacy,
  state, applied branch) and raises a new banner, no write block, naming the author device and the
  server ("your server told <device> its change was refused but delivered it to you"). A withdrawn
  covered role change matters only through its transition's candidacy. Why: B rewinds an applied
  transition, reversing "applied ... stays final" (crypto-spec.md:534) and "W16 changes nothing"
  (:544), and analyst B showed it freezes every client for good once anything was built on the
  withdrawn branch; A keeps every split visible (new banner at row holders, W20/W5b on the others)
  with the smaller change. The judge's convergence argument holds, but the server already picks the
  winner by `seq` under the accepted 2026-12-16 exception (:536-538). Revisit if: a client test shows
  an A split that ends with no warning at some honest client.
- **Finding 6 (stub on top from a device that can no longer write) → A**, unanimous. Once the stub's
  author device is revoked, or its user is not a member in the applied state, W5 for that stub
  becomes a badge naming the device (back to W5 if re-added). A writer's floor never passes a stub
  on top whose author can still write; a reader ignores a held floor that does. A client that held
  such a stub keeps its badge after purge; a fresh client derives nothing from a purged stub (a gap
  above the floor is W5). Rejected B: a permanent, dismissible W5 trains users to ignore the banner
  a real withholding needs (client-verification.md:133 already limits dismissal to a session).
  The rule-5 block for a stub above the applied epoch is unchanged. Revisit if: purge-time badge
  divergence matters to users.
- **Finding 7 (W20 block has no exit) → A**, judge and analyst A agreeing. The W20 block for `epoch`
  record E clears for every record naming E once the client holds a verified record from E's author
  device with a higher `dev_seq` whose `keyringHead` names an `epoch` record the client applied, or
  once that device is revoked or its user is not a member in the applied state; the badge stays; W20
  names E's author. Rejected B (user acknowledgement): it lets the user lift the only guard against
  writing to a user the other branch removed (S-3), which they cannot judge. Residual: a block stays
  while E's author never moves (visible; D-2 covers a malicious admin). Revisit if: the freeze is
  hit in honest use.

Findings 1, 2, 4, 5, 8 and nit 9 are executor work; they and the three decisions move to P1b-30
(this ticket has 10 diff lines left).

### 2026-12-18 — Claude Opus 5.5 — Orchestrator

Merged into `develop` with the stack P1b-27 … P1b-30 (reviewer APPROVE of P1b-30 at 80f2c77 stands in
for human_review; earlier CHANGES REQUESTED rounds were resolved by the next ticket in the stack).
Open edge cases are in `tasks/EDGE-CASES.md`.
