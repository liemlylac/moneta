---
id: P5-104
title: Spec the inputs of wallet balances: hidden winners, snapshot repair, inviter computation
phase: 5
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-101]
allowed_paths:
  - docs/spaces.md
  - docs/crypto-spec.md
  - docs/client-verification.md
allow_protected:
  - docs/spaces.md
  - docs/crypto-spec.md
  - docs/client-verification.md
verify:
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json
max_diff_lines: 300
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Spec the inputs of wallet balances: hidden winners, snapshot repair, inviter computation.

## Context

- `tasks/QUESTIONS.md` § P5-35 contract questions; Open questions and Log of `P5-35`

## Requirements

1. Three levels of evidence: a verified readable row supplies payload and key class; an authenticated hidden row with established write authority supersedes an older readable row (LWW); a standalone stub is only chain evidence: on top it leaves the balance unconfirmed (W5, badge form) and never changes the winner. Keyring withdrawal rules stay. Say what older copies a from-join reader cannot authorize count for (completeness and cut, never authorization).
2. Snapshot repair: the builder takes the verified admission, the record id and next version, the previous cut and config when verified and available, and the new contents. Keep the cut monotone against any known verified cut. With no previous config the fresh one must fit, else fail. Say what evidence binds a refused version 1 (a stub has no payload) and what happens when the id is lost.
3. Later writes by a from-join inviter: target opening balance = confirmed inviter total minus the transactions whose winners the target opens, per currency; config and coveredIds partitioned the same way. Preconditions: both own-view flags, one mirror revision, approved cut, empty push queue, no W5 or W23, every target-visible contribution accounted for. Otherwise sign nothing.

## Acceptance criteria

- [ ] Each rule names its failure behaviour and warning
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-104-spec-balance-inputs.md` passes

## Out of scope

- Server rules and the frozen vectors.

## Open questions

_None._

## Log

### 2027-01-02 — Claude Sonnet 5.6 — Planner

From the P5-35 contract consult (Codex `gpt-6.2-sol`) and the decision in `QUESTIONS.md`.
