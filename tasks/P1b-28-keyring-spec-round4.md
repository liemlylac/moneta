---
id: P1b-28
title: Keyring spec round 4: server tip rule, joiner race, role-change gaps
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
  - tasks/P1b-28-keyring-spec-round4.md
  - tasks/QUESTIONS.md
allow_protected:
  - docs/crypto-spec.md
  - docs/spaces.md
  - docs/client-verification.md
  - docs/sync-protocol.md
  - docs/server.md
verify:
  - pnpm format:check
max_diff_lines: 300
roadmap: []
claimed_by: Claude Opus 5.5
branch: task/P1b-28-keyring-spec-round4
attempts: 0
---

## Goal

Fix the round-4 review findings on P1b-27's keyring spec, split out because P1b-27 reached its
diff limit (567/600). After this ticket, P1b-08 and the server push endpoint can be implemented from
the spec without guessing.

**Stacked on P1b-27.** The branch is cut from `task/P1b-27-keyring-rules-spec` at 6b8f681, not from
`develop`. Run the gate with `GATE_BASE=task/P1b-27-keyring-rules-spec`. P1b-27 is not `depends_on`
here only because it is still `review` (the gate requires `done`); the two merge together, P1b-27
first, after the human approves both. P1b-27's round-4 CHANGES REQUESTED is resolved by this ticket.

## Context

- `AGENTS.md` — INVARIANTS (esp. #1, #2, #3, #12, #13, #14, #27)
- `tasks/P1b-27-keyring-rules-spec.md` (on this branch) — its whole Log, especially the 2026-12-18
  "Planner (autonomous decision)" entry (OQ2, OQ3, round-3 #1)
- Round-4 review: `/Users/thanhliem/sources/liemlylac/moneta/.git/moneta-ai-reviews/P1b-27.md`, the
  last report (head 6b8f681)
- `docs/crypto-spec.md` § Records, § Integrity against a withholding server, § Keyring and epochs
- `docs/sync-protocol.md` § Push, § Pull, § Conflicts
- `docs/client-verification.md` § Record pipeline, the state table and the warning table
- `docs/spaces.md` § Spaces, § History visibility; `docs/server.md` (stubs, `space_members`)

## Requirements

Human decisions, 2026-12-18 (answered in chat; they replace the server half of OQ3):

1. **R4-1 Server tip rule (finding 1).** Replace the OQ3 tip and acceptance rule in
   sync-protocol § Push:
   - Tip = the accepted transition with the highest epoch; among equal epochs, the lowest `seq`
     (mirrors H1 for an honest server). Current epoch = tip's epoch; `space_members` = tip's `sealed`.
   - The server accepts a transition only into the tip's epoch (a competitor whose parent is the
     tip's parent) or into tip epoch + 1 (whose parent is an accepted `epoch` record at the tip's
     epoch). Genesis only when the space has no epoch.
   - The author's user must be `admin` in the parent's `sealed` and `admin` in the tip's `sealed`.
   - The current epoch never goes down.
   - Re-check the W4/W12 admin recovery rotation paragraph against this rule and fix it so the honest
     race, the stale offline admin and the demoted admin cases in the review neither freeze the space
     nor lower the epoch. Add hostile-server / hostile-member rows to client-verification if needed.
2. **R4-2 Joiner race (finding 2).** Replace the from-join joiner rule (crypto-spec ~453-454): J
   treats its admission as superseded, silently, when it holds a lower-`seq` competitor on the same
   parent whose author is `admin` in the parent's `sealed`. J then waits for the redo (the inviter
   re-adds J at the next epoch) and raises W5 only after a full resync without one. W16 only when a
   competitor names a different parent. Make the "Only a misbehaving server causes these" sentence
   true again or reword it.

Executor work (no decision needed):

3. **Finding 3 (round-3 #1 gaps).** (a) Net demotions are applied in the `(author_device_id,
dev_seq)` order of their surviving change, ascending; state it so a mutual demote has one result.
   (b) A covered change whose target is not a member also gets the `skipped` state; widen its
   definition and the state-table row. (c) "Not a member" is judged after the transition's
   `add`/`remove` records.
4. **Nit 4.** Reword "as LWW" in the role-change order so it shares only the comparison method
   (bytewise canonical text), not the winning direction.
5. **Nit 5.** Say how a fresh device opens its own records before adopting a chain (trial-decrypt
   with the `EK` of each held `epoch` record of that epoch that seals to its user), and that devices
   revoked above their cutoff are excluded.
6. **Nit 6.** sync-protocol: link the purge-horizon rule to crypto-spec rule 3 instead of
   "(or below the purge horizon)". Stub field names and the pull example stay with P1b-27 Open
   question 4 (Phase 2b `spec/`).
7. Record R4-1 and R4-2 in `tasks/QUESTIONS.md` under **Answered** (date 2026-12-18), and add under
   the OQ3 entry in "Decided without the human" that its server half was replaced by R4-1.
8. Do not change any byte encoding, KDF label, AAD field or vector file. No payload change.

## Acceptance criteria

- [x] R4-1 and R4-2 are written normatively, consistent across crypto-spec, sync-protocol,
      client-verification, spaces and server.md
- [x] Each of the review's three freeze scenarios (honest race, stale offline admin, demoted admin)
      is walked through in the Log against the new rule, ending with no freeze and no epoch rollback
- [x] Findings 3a–3c and nits 4–6 resolved in the spec text
- [x] No byte encoding, label, AAD, payload field or test vector changed
- [x] `GATE_BASE=task/P1b-27-keyring-rules-spec scripts/ai/gate.sh tasks/P1b-28-keyring-spec-round4.md`
      passes

## Out of scope

P1b-27 Open questions 1 (H2 code ticket) and 4 (follow-ups); amending AGENTS.md INVARIANT #27
(human only); any code under `packages/`.

## Open questions

## Log

### 2026-12-18 — Claude Opus 5.5 — Planner

Split from P1b-27 after its round-4 review (CHANGES REQUESTED at 6b8f681, diff 567/600). The human
answered both decisions in chat: R4-1 highest-epoch tip rule, R4-2 silent supersede for the joiner,
and chose to split the ticket rather than raise P1b-27's limit.

### 2026-12-18 — Claude Opus 5.5 — Executor

R4-1 in sync-protocol § Push (tip, acceptance, refused-transition redo, W4 recovery); R4-2 in
crypto-spec § Epoch transitions plus a joiner exception in § Concurrent transitions; 3a–3c, nit 4
in the state-at-`e+1` paragraph and the `skipped` state; nit 5 in § Genesis; nit 6 in sync-protocol
§ Conflicts; two hostile-test rows; QUESTIONS.md. spaces.md and server.md needed no change (they
only name `space_members` as an index and "current epoch" as an abuse check). No encoding, label,
AAD, payload field or vector touched.

Freeze walks (tip T at epoch t; "ok" = accepted):

- **Honest race.** Admins A, B write X, Y into e+1 on T_e. X gets the lower `seq`: tip X, Y ok as a
  competitor (parent = tip's parent, B admin in T_e's and X's `sealed`). Clients apply X (lowest
  `seq`), Y superseded. Next transition on X into e+2: ok. If X demoted B, Y is refused (not admin
  in tip's `sealed`): W12, B pulls, applies X, is demoted, nothing to redo. If Y arrives after an
  e+2 on X: refused (epoch not t or t+1), B redoes on e+2. No freeze, epoch never lower.
- **Stale offline admin S** (applied e+1, tip e+5) pushes e+2 on T_{e+1}: refused (e+2 ∉ {e+5,
  e+6}). W12 → S pulls, applies to e+5, redoes on top as e+6 if still admin: ok. Pushing e+5 on
  T_{e+4} (tip's parent): ok as a higher-`seq` competitor, superseded silently, S redoes. The
  current epoch stays e+5 throughout.
- **Demoted admin D** (admin at e, demoted by e+3, tip e+5): e+2 on T_{e+1} refused (epoch);
  e+5 on T_{e+4} or e+6 on the tip refused (not admin in parent's or tip's `sealed`). Demoted by
  the tip itself and pushing a competitor on the tip's parent: refused by the tip check. D cannot
  lower or fork the epoch; others keep writing at e+6.

Readings I made myself (reviewer, please check):

1. "Accepted `epoch` record at the tip's epoch" for t+1 is any accepted one, not only the tip, so
   clients that skipped an invalid lowest-`seq` tip and applied a later competitor can still move
   on; W4 then clears once their e+2 becomes the tip.
2. A refused transition is never re-pushed; the author redoes on its newest applied epoch.
3. R4-2 "lower-`seq` competitor on the same parent" counts only competitors into the admission's
   epoch; the redo's parent (the winner) is exempt from the "held unapplied parent" W16 rule.
4. A non-member target is judged after `add`/`remove`, and such a change is `skipped` (badge),
   applied before promotions; mutual demotes: the first in `(author_device_id, dev_seq)` order
   applies, the second is skipped if it would leave no admin.
5. "Only a misbehaving server causes these" reworded: a malicious admin who builds an `epoch` on a
   transition the others skipped (server accepts it: parent at tip's epoch) makes them raise W16.
   Not new (the OQ3 rule allowed it too) and no worse than an admin removing everyone validly;
   same for an invalid lowest-`seq` tip whose `sealed` drops the other admins (their pushes get
   W12). Not blocking, but worth a look.
6. QUESTIONS.md: this branch predates develop's "Decided without the human" section; I copied it
   verbatim and added the OQ3 note, so the merge conflict is trivial.
