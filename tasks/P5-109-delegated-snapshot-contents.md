---
id: P5-109
title: Compute an invitee's snapshot from the inviter's confirmed view
phase: 5
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-106, P5-107]
allowed_paths:
  - packages/sync-core/src/sync/snapshot-contents.ts
  - packages/sync-core/test/snapshot-contents.test.ts
allow_protected: []
verify:
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json
  - pnpm -F @moneta/sync-core exec vitest run --passWithNoTests=false
  - pnpm typecheck
max_diff_lines: 600
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Compute an invitee's snapshot from the inviter's confirmed view.

## Context

- `tasks/QUESTIONS.md` § P5-35 contract questions; Open questions and Log of `P5-35`

## Requirements

1. Implement the computation and preconditions of `P5-104`; integer arithmetic; refuse when an input cannot be proven.

## Acceptance criteria

- [ ] Tests: nested invitations, hidden edit then repair, several currencies, config change, deletion, missing keys, demoted inviter
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-109-delegated-snapshot-contents.md` passes

## Out of scope

- Server rules and the frozen vectors.

## Open questions

_None._

## Log

### 2027-01-02 — Claude Sonnet 5.6 — Planner

From the P5-35 contract consult (Codex `gpt-6.2-sol`) and the decision in `QUESTIONS.md`.
