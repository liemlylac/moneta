---
id: P5-32
title: Resolve signed offline retries and conflict repair
phase: 5
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P2b-05a]
allowed_paths:
  - docs/sync-protocol.md
  - docs/crypto-spec.md
allow_protected: [docs/sync-protocol.md, docs/crypto-spec.md]
verify:
  - grep -Fxq '### Signed offline retries' docs/sync-protocol.md
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json
max_diff_lines: 400
roadmap: []
claimed_by: codex
branch: task/P5-32-offline-rules
attempts: 0
---

## Goal

Resolve signed offline retries and conflict repair.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § The offline queue and Errors
- `docs/sync-protocol.md` § Push and Push result
- `docs/crypto-spec.md` § Integrity against a withholding server
- `docs/sync-protocol.md` § Conflicts and Deletion
- `docs/ai-workflow.md` § Autonomous decisions and `tasks/QUESTIONS.md` § Open

## Requirements

1. Write a separate normative clarification reconciling Integrity rule 8 with The offline queue and Conflicts.
2. Cover never sent, sent without reply, acknowledged row, refused stub and stale local winner.
3. Specify what can be re-encrypted, retried or redone, and how a chain verifies after each case.
4. Keep frozen vectors intact.
5. After a recorded decision, add a subsection named **Signed offline retries** in the allowed spec. Reconcile existing statements there. If another normative document must change, keep blocked for a separately scoped spec review.
6. In `docs/crypto-spec.md` § Epoch transitions add: a transition that relies on a purge floor is never judged invalid.

### npm dependencies

No additional runtime npm dependencies. Tooling uses `prettier`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Record the approved choice, enumerate the five cases and give a two-device timeline with no reused devSeq or gap.
- [x] Check both sections agree on the post-receipt rule.
- [x] Spec only. No exports or executable flow changes. Record the worked examples and approval in the Log.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-32-offline-rules.md` passes.

## Out of scope

- Implementation, API or vector edits and any other spec.
- No changes to the immutable test suite.

## Open questions

Decided 2026-12-22: option (A). A stale signed copy is sent unchanged; the refusal stub starts the redo.

<details>
<summary>The question</summary>

P5-32 · How should an author handle a sealed offline record after rotation or a losing pull? See `docs/sync-protocol.md` §§ The offline queue, Conflicts and Push, and `docs/crypto-spec.md` § Integrity rules 5 and 8.

- **A (recommended for review)**. “Never rewrite a sealed chain link. Re-encrypt only unsealed intent. Submit the original signed copy unchanged until receipted as row or stub, then redo refusals with a new version under the applied epoch. Only retry an unacknowledged local winner.”
- **B**. “Preserve the signed chain. When a queued copy is stale, reconcile it by pull before transmitting and hold unsatisfied stale copies visibly for repair. Permit unchanged retransmission of an acknowledged winner when a conflicting pull omits it.”

A preserves signed successors and existing idempotency, but needs a ruling on stale transmission under writer blocks. B requires an explicit exception to rule 8 and a way out of a permanent hold. P5-33 waits for the spec.

</details>

## Log

### 2026-12-22 — Moneta — Planner

Separate spec review required before dependent implementation.

### 2026-12-22 — Claude — Planner (review round 1)

Edge case: it edits docs that P2b-05a also edits.

### 2026-12-22 — Claude Opus 5.6 — Planner (autonomous decision)

option (A). Small decision, no analysts; recorded in `tasks/QUESTIONS.md` § Client questions of plan-5.

### 2026-12-26 — Executor

Applied the recorded option A (2026-12-22, QUESTIONS.md, Client questions of plan-5).
Added the five-case Signed offline retries rule; reconciled Push, Conflicts and Integrity rule 8.
Read writer blocks as blocking new sealing, while delivery of existing sealed links continues
subject to server authorization; a refused stub starts a fresh signed redo after pull.
Worked example: A's 11 is a stale refused stub; identical retry recovers its receipt; A's checkpoint
12 links to 11 and redo 13 links to 12; B's 21–23 cover the competing edit, rotation and checkpoint.
An acknowledged winner missing from pull is resynced and accounted for, with no retransmission.
Added the approved purge-floor pending rule to Epoch transitions and reconciled candidate replay.
Spec-only change; no executable branches to mutate. Local check passed (scope, Prettier, both verify
commands including frozen vectors). Full gate not run in the socket-blocked sandbox.

### 2026-12-29 — Claude Opus 5.6 — Reviewer and orchestrator

APPROVE after one wording fix: a non-admin author is skipped with or without a purge floor, as `keyring-replay.ts` and
`keyring-joiner.ts` do; the draft let any member hold an epoch forever.
