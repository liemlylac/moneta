---
id: P1b-08e
title: Writer rule 5, W5b, W19, W20 and re-writes of superseded records
phase: 1b
status: done
size: L
risk: high
tier: A
human_review: required
depends_on: [P1b-08d]
allowed_paths:
  - packages/crypto/src/v2/write-rules.ts
  - packages/crypto/src/v2/integrity.ts
  - packages/crypto/test/v2/write-rules.test.ts
  - packages/crypto/test/v2/integrity.test.ts
  - packages/crypto/test/v2/e2e/keyring-withholding.test.ts
allow_protected:
  - packages/crypto/test/v2/integrity.test.ts
verify:
  - test -f packages/crypto/test/v2/write-rules.test.ts
  - test -f packages/crypto/test/v2/e2e/keyring-withholding.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/write-rules.test.ts test/v2/integrity.test.ts test/v2/e2e/keyring-withholding.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 800
roadmap:
  - Space keyring: epoch creation, member add/remove records (D5, D15), linked-space membership
claimed_by: Claude Opus 5.5
branch: task/P1b-08e-keyring-write-rules
attempts: 2
---

## Goal

A client knows, from records it holds and the keyring it applied, whether it may write in a space
and why not (crypto-spec § Integrity rule 5), with every block named after the device or author
that causes it, and where to re-write its own superseded records. This closes the hidden-revocation
gap: a member never keeps writing under an epoch a removed member can read while the client holds
evidence of a newer transition. Completes the keyring ROADMAP item.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (esp. #13, #14, #27)
- `docs/crypto-spec.md` § Integrity rules 3, 4, 5, 7 (blocks, exits, carve-outs, removal
  exemption), § Concurrent transitions (W20 block and its exits, redo once then once per newly
  applied epoch, re-write rules, W18, residual risks, W19), § Keyring and epochs (withdrawn
  `keyringHead` counts as missing)
- `docs/client-verification.md` W5, W5b, W12, W16, W18, W19, W20, W21 and the hostile-server rows
- `tasks/P1b-29-keyring-spec-stub-detection.md`, `tasks/P1b-30-keyring-spec-stub-fixes.md` (Logs,
  walks), `tasks/EDGE-CASES.md` EC-03, EC-04, EC-10 … EC-21 (accepted behaviour; do not fix)
- Merged code: `src/v2/integrity.ts` (`writeAllowed`, `stubsOnTop`), `src/v2/keyring-replay.ts`,
  `src/v2/keyring-joiner.ts`

## Requirements

1. `writeBlocks(input): WriteBlock[]` in `write-rules.ts`, empty when writing is allowed. `input`:
   the held entries, `assessSpace` result, the replay / joiner output (applied chain and state,
   pending candidates, skipped or superseded `epoch` records, warnings), `isRevoked`, and the epoch
   the client wants to write under. Each block is `{ code: 'W5b' | 'W16' | 'W19' | 'W20' | 'W21' |
'stale_epoch', deviceIds, recordIds }`. Causes (rule 5): an epoch older than the newest applied;
   a held record naming a `keyringHead` the client lacks, a withdrawn `epoch` record or a pending
   transition's `epoch` record; the `epoch` record of a pending candidate on the applied parent; a
   stub at an epoch above the applied one with no later version from its author; W16, W19, W20,
   W21 from replay.
2. **Exits and badges** exactly as rule 5 states: a W5b block or rule-4 W5 caused by a device whose
   user is not a member in the applied state clears to a badge (returned separately, not a block);
   revocation alone clears neither, except the rule-3 W5 of a stub on top; a room admin's
   transition removing that user is not blocked by blocks caused only by that user's devices
   (`input.removingUsers`); the carve-out (a pending candidate's `epoch` record, or a stub above the
   applied epoch by a device of an admin in the applied state) keeps its block in every case.
3. **W20 block** (§ Concurrent transitions): P1b-08c already classifies a non-`epoch` record naming
   a skipped or superseded `epoch` record E as superseded and flags its author device; here it
   blocks while E's `sealed` lacks a user of
   the applied state; the block clears once an applied transition's `epoch` record comes from E's
   author device with a higher `dev_seq` than E, or that device is revoked, or its user is not a
   member or not an admin in the applied state; a held unapplied transition, a checkpoint or a
   withdrawal never clears it; the badge stays.
4. **W19**: a W16 or held W12 whose cause is a complete, all-rows transition the client skipped as
   invalid → W19 naming that transition's author and verified role at `e`.
5. **Re-writes** `rewriteTarget(record, applied)`: a superseded or refused own record goes under the
   newest applied epoch, with `HK` when a from-join member admitted at or after the record's epoch
   exists (D18), never under an epoch sealed to a user the losing transition removed (then `wait`,
   W18). Keyring records are never re-written (withdrawn instead). `redoAllowed(history)`: once
   after a refusal, then at most once per newly applied epoch; otherwise hold W12.
6. Replace `writeAllowed` in `integrity.ts` with `writeBlocks` (remove it and its tests in
   `integrity.test.ts`; keep every other assertion there). Nothing else in `integrity.ts` changes.

## Acceptance criteria

- [x] **Hidden revocation:** the server withholds A's `remove` of R (a gap) but serves its `epoch`
      record: C gets a W5b block naming A's device and may not write under `e`
- [x] A stub at `e+1` by an admin's device blocks C's writes under `e`; the author's withdrawal
      clears it; revoking that device does not
- [x] A member's record naming a bogus `keyringHead` blocks (W5b naming it); once an applied
      transition removes that member the block becomes a badge; A's removing transition itself is
      not blocked by it
- [x] W20: B's record naming E (which drops U) blocks C; B's checkpoint or withdrawal does not clear
      it; an applied rotation from B's device with a higher `dev_seq` does; B demoted in the applied
      state does
- [x] W19 names the author of an invalid, skipped, all-rows transition that causes a W16
- [x] `rewriteTarget` returns `wait` when every newer epoch seals to a user the losing transition
      removed, and `HK` for a pre-join re-write; `redoAllowed` allows one redo, then one per newly
      applied epoch
- [x] Writing under an epoch below the newest applied → `stale_epoch`
- [x] New e2e `e2e/keyring-withholding.test.ts`: Alice removes Mallory; the server hides the
      `remove` from Carol but serves a later record of Alice naming it; Carol's client refuses to
      write (W5b naming Alice's device), and after the server serves it Carol applies it, writes
      under the new epoch, and Mallory cannot open that record
- [x] Unit tests for every export, failure paths included
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-08e-keyring-write-rules.md` passes

## Out of scope

- Push, retry and redo scheduling, and showing warnings (sync and client layers)
- Fixing any EDGE-CASES.md entry (each is accepted behaviour until a spec ticket changes it)
- `docs/`, `packages/crypto/src/index.ts`, v1 code, `vectors.json`

## Open questions

1. **Removal exemption scope (EC-14, spec silent).** Rule 5 says a room admin's transition that
   removes a user "is not blocked by blocks caused by that user's devices alone", and rule 5's
   blocks include the W16, W19, W20 and W21 warnings. Does the exemption also lift a W16, W19, W20
   or W21 block whose only cause is that user's devices (a W20 from that user's record naming E, a
   W16 from that user's `epoch` record, a W19 naming that user as the author of the skipped
   transition, a W21 naming that user as the inviter)?
   - A. Only W5b blocks and rule-4 W5 (the sentence sits in the W5b paragraph). An admin blocked by
     W16, W19, W20 or W21 from user B cannot write the removal of B; EC-10 stays as written.
   - B. Every block whose only causes are that user's devices, W16, W19, W20 and W21 included.
     Lets an admin remove a member who froze writes through W20; a removal is then written while
     a branch that drops someone is visible.

   **Decided 2026-12-20 (autonomous): B narrowed to W20** — see the Log entry "Planner (autonomous
   decision)". Implement in requirement 2: `removingUsers` lifts W5b blocks, rule-4 W5 and a W20
   block whose `epoch` record E comes from a device of the removed user; W16, W19 and W21 still
   block the removal. It supersedes the branch's earlier A (orchestrator ruling, 2026-12-21).

## Log

### 2026-12-19 — Claude Opus 5.5 — Planner

Split from P1b-08 (see its Log): writer rule 5 and W20, the last keyring part; it completes the
ROADMAP keyring checkbox. `blocked` on Open question 1 only (from EDGE-CASES EC-14). Editing
`integrity.test.ts` (removing the `writeAllowed` tests) is allowed by the orchestrator under the
human's full-automation instruction, because rule 5 as merged replaces that function.

### 2026-12-19 — Claude Opus 5.5 — Planner (review round 1)

Plan review CHANGES REQUESTED at 28e5069: Open question 1 names W16, W19, W20 and W21; W20
classification moved to P1b-08c (this ticket keeps the block and its exits); `max_diff_lines`
600 → 800 (rule 5 causes, exits and carve-outs, W19, W20, re-writes and their tests do not fit
600).

### 2026-12-19 — Claude Opus 5.5 — Planner (review round 2)

Review round 2: `size: L`.

### 2026-12-20 — Claude Opus 5.5 — Planner (autonomous decision)

**Open question 1 (removal exemption scope, EC-14) → A.** The exemption lifts only a W5b block
(W23 above the applied epoch included, which blocks as W5b) and a rule-4 W5 whose only causes are
the removed user's devices; W16, W19, W20 and W21 still block that removal. Judge and Analyst A
chose A; Analyst B found full B unsafe and proposed a narrowed B for W20 only (dissent recorded).

- Why not B: a W16 is caused partly by the server's `seq` order (crypto-spec.md:616-626), so
  "only that user's devices" is not decidable from verified data, and an exempt removal written on
  a forked branch deepens the fork for fresh devices (INVARIANT #27; choice order rule 2). W16 has
  no exit on removal anyway ("keeps its branch and stops writing", :625-626); W19's remedy is a new
  space (:658-666, client-verification.md:130); a W21 joiner is not a member of the winning branch.
- Why not the W20-only variant: W20 exists to stop writes U can read while E (B's removal of U)
  is unsettled (:633-640). Removing B seals e+2 to U, and W20 then clears for everyone (non-member
  exit, :638): B's pending removal of U is dropped with nobody told (EC-15 shape) — choice order
  rule 3. A is also reversible (loosening later needs no data migration; removals written under B
  cannot be undone, rule 4) and the smaller change (rule 5).
- Premises checked: crypto-spec.md:298-316 (block list :305, exemption :312-313 in the W5b
  paragraph); :622-626 (W16); :633-641 (W20 block and exits keyed on E's author device);
  :657-666 (accepted malicious-admin freeze, W19/W21); client-verification.md:116, :127, :130-132;
  tasks/EDGE-CASES.md EC-10, EC-14, EC-15. Unverified, not decisive: whether a demotion
  (`role`) record is itself a rule-5 write (it is a write by rule 5's wording); whether a fresh
  device that holds only E's withdrawal classifies records naming E as W5b rather than W20.
- Rejected: B (above). EC-10 stays as written (exit by revoking B's device, B's redo, or a
  transition from an admin who does not hold the cause); a malicious admin freezing through W20
  joins the accepted residual risk of EC-01.
- Revisit if: honest W20 freezes from refused redos show up in practice; a spec ticket adds a W20
  exit that never seals to U (e.g. a removal of B that also removes every user E dropped); or
  demotion turns out not to be a write and EC-10 then has an exit to reuse.
- Status `todo` (still waits on P1b-08d).

### 2026-12-20 — Claude Opus 5.5 — Planner (autonomous decision, second run on `develop`)

**Open question 1 → B narrowed to W20.** Rule read for requirement 2: "A room admin's transition
that removes that user is not blocked by blocks caused by that user's devices alone: a W5b block, a
rule-4 W5, or a W20 block whose `epoch` record E comes from one of that user's devices. W16, W19 and
W21 blocks, and every block with another cause, still block it."

- Why: W20 already clears once E's author "is not a member, or not an admin, in the applied state"
  (crypto-spec.md:638-639), so the exemption only makes an existing exit reachable and adds no new
  exposure to U. Under A that exit is unreachable when the server refuses B's redo (EC-10): demoting
  or removing B are writes rule 5 blocks (:299-305), and only B's own UMK revokes B's devices
  (identity-and-auth.md:159-160; P1b-30 round-2 amendment), so a malicious or absent admin B freezes
  the space for good — the outcome P1b-30 round-1 #2 already rejected.
- Rejected: A (permanent W20 freeze with no in-band exit); unrestricted B (W16 has no non-member
  exit, :623-626, so a removal on a server-steered branch seals the next epoch to U, deepens the fork
  and does not even unblock; W19 and W21 are recovered out of band, :657-666).
- Premises checked: crypto-spec.md:299-315 (rule 5, exemption in the W5b paragraph), :550-556
  (validity never reads rule 5, so honest clients cannot diverge), :610-618, :623-626, :632-641,
  :645-656, :657-666; identity-and-auth.md:159-160; client-verification.md:131, :134.
- Judge picked this; Analyst B proposed the same narrowing (B′); Analyst A favoured A. Dissent
  recorded; the higher rule (no permanent freeze, same exposure as the existing exit) decides.
- Follow-ups: EDGE-CASES EC-14 decided, EC-10 exit widened, new EC-68 (plain member freezes through
  W20) and EC-69 (B's pending removal of U is dropped, as EC-15). A spec ticket rewords crypto-spec
  rule 5 and client-verification W20 when docs are next touched.
- Revisit if: a later spec change gives W16 a non-member exit, or a human wants the removal to also
  drop every user E dropped (Analyst B's stricter B′).

Status `todo` (waits on P1b-08d).

### 2026-12-21 — Claude Opus 5.5 — Executor

Merged `develop` (P1b-08d); conflicts only in `tasks/` (kept both OQ1 Log entries, took
`develop`'s EDGE-CASES.md and QUESTIONS.md). Implemented OQ1 as A, as then instructed.

Done: `write-rules.ts` (`writeBlocks`, `writeBadges`, `rewriteTarget`, `redoAllowed`);
`writeAllowed` removed. OSS check: Keybase team sigchains (BSD-3) refuse to use a stale key
generation once a newer link is referenced, OpenMLS (MIT) refuses to send in an old epoch; neither
handles a withholding server, so only the "block on evidence of a newer state" idea is reused.
Every test was mutation-checked (each guard in `write-rules.ts` broken once; all caught).

Spec readings (reviewer, please check):

- No `integrity` input: a `keyringHead` names an `epoch` record, which every reader opens under
  K_pub, so "lacks" = no held opened `epoch` record with that hash (a withdrawn one is a stub).
- "Rule-4 W5" in rule 5's exits = the W5b from a lacking `keyringHead`; a `dev_seq` gap alone
  never blocks.
- A row above the applied epoch that the client cannot open (still `pending`) counts like a stub
  (it may equally hide a transition); this also covers W23 above the applied epoch.
- W19 from a held W12 needs `heldW12` and a skipped, complete, non-author-check candidate on the
  applied parent; completeness is re-derived (rows, `seen`, own `dev_seq`). W16 stays beside W19.
- `rewriteTarget` waits (W18) when HK is needed and the writer holds none; the removed users are
  the losing E's parent state minus E's `sealed` (throws if that state is not applied).

Edge cases: a server that withholds the transition and every later record of its author leaves
no rule-5 cause (only W5 from `seen` gaps); W19 omits the role when E's parent is not applied.

### 2026-12-21 — Claude Opus 5.5 — Executor (OQ1 ruling)

Orchestrator ruling: `develop`'s "B narrowed to W20" (4a5f400) is authoritative; the A entry above
is superseded. Merged `develop` again. `w20()` now lifts a W20 whose E comes from a device of a
user in `removingUsers`; W16, W19, W21 and W20 from another user's E still block (tests fail
without the change: lifted removal, Mallory's record naming Bob's E, W16/W19/W21 with removals).

### 2026-12-21 — Reviewer (round 1)

APPROVE at 31474be. Gate 800/800; OQ1 (B narrowed to W20) checked; 29/36 mutants killed. Test gaps
(rewriteTarget parent-state lookup, W19 completeness and heldW12 candidate) carried as EC-104;
edge cases EC-105..EC-107.

### 2026-12-21 — Orchestrator

Merged into `develop` (reviewer APPROVE stands in for human_review); status done.
