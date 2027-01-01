---
id: P5-105
title: Expose authoritative copy judgments from the apply path
phase: 5
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-104]
allowed_paths:
  - packages/sync-core/src/sync/apply-records.ts
  - packages/sync-core/src/sync/copy-judgments.ts
  - packages/sync-core/src/sync/payload.ts
  - packages/sync-core/src/sync/integrity.ts
  - packages/sync-core/test/copy-eligibility.test.ts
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

Expose authoritative copy judgments from the apply path.

## Context

- `tasks/QUESTIONS.md` § P5-35 contract questions; Open questions and Log of `P5-35`

## Requirements

1. Per `P5-104`: expose eligibility, key class, signed identity, hidden state and accounting data for one mirror revision. Keep the P5-95 refusal handling.

## Acceptance criteria

- [ ] Tests: reversed delivery order, unauthorized higher copy, hidden edit and deletion, refused stub, revocation after acceptance, reopened mirror
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-105-copy-judgments.md` passes

## Out of scope

- Server rules and the frozen vectors.

## Open questions

_None._

## Log

### 2027-01-02 — Claude Sonnet 5.6 — Planner

From the P5-35 contract consult (Codex `gpt-6.2-sol`) and the decision in `QUESTIONS.md`.
