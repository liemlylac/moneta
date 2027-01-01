---
id: P5-106
title: Let hidden winners replace readable copies in the derived views
phase: 5
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-105]
allowed_paths:
  - packages/sync-core/src/sync/copy-judgments.ts
  - packages/sync-core/src/sync/projection.ts
  - packages/sync-core/src/sync/rebuild.ts
  - packages/sync-core/src/local/
  - packages/sync-core/test/hidden-winners.test.ts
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

Let hidden winners replace readable copies in the derived views.

## Context

- `tasks/QUESTIONS.md` § P5-35 contract questions; Open questions and Log of `P5-35`

## Requirements

1. Apply hidden-winner replacement consistently in settlement, projection and rebuild; keep rollback, purge and newer-format behaviour.

## Acceptance criteria

- [ ] Tests: a hidden edit or deletion removes the older entry, in both delivery orders and after rebuild; a stub alone removes nothing
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-106-hidden-winners.md` passes

## Out of scope

- Server rules and the frozen vectors.

## Open questions

_None._

## Log

### 2027-01-02 — Claude Sonnet 5.6 — Planner

From the P5-35 contract consult (Codex `gpt-6.2-sol`) and the decision in `QUESTIONS.md`.
