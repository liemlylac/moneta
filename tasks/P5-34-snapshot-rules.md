---
id: P5-34
title: Specify the admission snapshot and balance cutoff
phase: 5
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P2b-05a]
allowed_paths:
  - docs/spaces.md
allow_protected: [docs/spaces.md]
verify:
  - grep -Fxq '### Snapshot selection and cutoff' docs/spaces.md
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json
max_diff_lines: 400
roadmap: []
claimed_by: codex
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
6. Write option (A) as decided below.

### npm dependencies

No additional runtime npm dependencies. Tooling uses `prettier`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Examples show both views before and after same-epoch activity, competing snapshots, edits and deletion.
- [ ] An out-of-order replay yields the same balance or a visible unconfirmed state.
- [ ] Spec only. No exports or executable flow changes. Record the worked examples and approval in the Log.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-34-snapshot-rules.md` passes.

## Out of scope

- Implementation, API or vector edits and any other spec.
- No changes to the immutable test suite.

## Open questions

Decided 2026-12-22: option (A).

<details>
<summary>The question</summary>

P5-34 · EC-100 and EC-101 in `tasks/EDGE-CASES.md`. Which snapshot and cut define a from-join balance?

- **A (recommended for review)**. “Only the admitting inviter’s signed snapshot is eligible. Base it on the verified state immediately before the admitting transition. Apply visible writes from the admission epoch once, including writes received before the snapshot. Conflicting eligible snapshots leave the balance unconfirmed pending repair.”
- **B**. “Use the inviter’s snapshot and its signed seen frontier as the cut. Include only effects beyond it. If previous versions needed to compute an edit delta are unavailable, show an unconfirmed balance until repair.”

A avoids counting same-epoch writes twice without reconstructing purged values. Check concurrent edits, missing evidence and config against both options before adoption. P5-35 must wait for the reviewed rule.

</details>

The two follow-up gaps (an old-epoch write in flight at the admission; adjustments of a losing hidden
edit) were decided on 2026-12-23: see **Decisions**. The options are in this file's git history.

## Decisions

One rule closes both gaps, with the existing signed forms only. Write it in **Snapshot selection and
cutoff**:

1. **What a snapshot holds.** Per currency, the sum of the winning copies of every transaction the
   from-join member cannot read, plus the config. It never includes a transaction readable under an `EK`
   of the admission epoch or later. Version 1 is written by the admitting inviter under `EK_{e+1}` from
   the state just before the admitting transition (option A above).
2. **Balance.** Winning version of that snapshot record + current rows of the visible transactions +
   `balance_adjustment` records beyond the snapshot's signed `seen` (by author device and `dev_seq`).
   An adjustment within `seen` is already in the snapshot and is not added.
3. **Unconfirmed.** The joiner's view is marked unconfirmed while it holds, beyond the snapshot's `seen`,
   (i) a copy (row or stub) from an epoch at or before `e`, or (ii) two different copies of the same
   unreadable record at the same `version`, one of them beyond `seen`. Both show in the signed envelopes.
4. **Repair.** A full-history admin client that sees (i) or (ii) writes the next `version` of the same
   snapshot record under the current `EK`, with recomputed balances and config. The inviter does it
   while still an admin, else any admin in the applied state. Concurrent repairs resolve by the normal
   LWW order; each one's own `seen` is its cut. A version by a non-admin is rejected.
5. **Full history.** A reader who holds the full history ignores snapshots and adjustments.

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
