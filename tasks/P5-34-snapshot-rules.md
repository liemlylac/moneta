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
