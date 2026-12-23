---
id: P5-34
title: Specify the admission snapshot and balance cutoff
phase: 5
status: blocked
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

### Admission cut with an in-flight old-epoch write

Option A fixes the snapshot's reference point. The transition's signed `seen` records what the
inviter held. It does not close the old epoch to writes before the transition is accepted. An
honest server can accept an old-epoch transaction or config write after the inviter fixes
`seen` and before it accepts the transition. The accepted write stays in the full-history view.
The joiner has neither the old key nor a rule that brings the write's effect across the cut.

- **(A) Close the predecessor epoch before signing the admission.** “Before signing an admission,
  the inviter must obtain a signed final chain head from every device still authorized to write
  in the predecessor epoch. Each device must finish submitting its old-epoch writes before
  acknowledging and may resume only under an applied successor or a signed cancellation of the
  close. Newly authorized devices must wait for the close to resolve. The inviter must verify
  the acknowledged ranges and compute both balance and config from that state. Without those
  acknowledgements, the admission waits.”
- **(B) Keep the admission cut and carry late effects forward.** “Keep the original snapshot cut.
  A full-history inviter must reconcile accepted predecessor-epoch writes outside the cut and
  publish a signed correction under the new EK. The correction must bind to the admission and
  identify the signed coverage it closes, contain only net balance changes and the resulting
  join-visible config, and be applied once. A joiner keeps the view unconfirmed until it holds
  the required closure evidence.”

(A) needs a signed close protocol in `crypto-spec.md` and coordination rules in
`sync-protocol.md`. (B) needs a separately specified completeness rule and a signed correction
form. A server timestamp or `seq` cannot close this gap.

### Adjustment evidence when hidden writes compete

The signed envelope orders versions of one record. A visible adjustment has its own record ID,
and its payload has only `currency`, `delta` and `at`. Chain order and `seen` can expose a missing
link. They do not identify the adjustment set's target and predecessor, or say whether the set
is complete. The ordinary LWW rule resolves the hidden copies but can retain every fresh
adjustment ID. The push contract assigns a batch's `seq` range atomically. It does not provide
readers signed evidence about which balance effects belong to the same edit.

- **(A) Bind every adjustment set to its hidden edit.** “An EK-readable signed form must identify
  the hidden predecessor and replacement by their signed record hashes and authenticate the
  complete set of currency deltas. The reader uses the existing LWW rule for the target record
  and applies only the delta chain from the cut to the winning copy. A missing needed hash,
  incomplete set or disconnected chain leaves the affected view unconfirmed until repaired.
  The form never carries the hidden transaction's payload or original date.”
- **(B) Have the inviter attest the aggregate at a later cut.** “For a restricted view, the
  inviter signs a replacement balance and config at a named verified frontier after resolving
  hidden edits and deletions by the normal LWW rule. The reader uses that aggregate in place of
  every effect it covers. The reader displays an unconfirmed balance while its evidence extends
  beyond the latest attested frontier and a hidden effect remains unresolved. The signed
  aggregate carries no per-transaction links.”

(A) needs a payload and privacy review for the new visible linkage. (B) changes the restricted
balance rule and requires a signed aggregate and coverage contract. Both need a separately scoped
spec review.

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
