---
id: P5-108
title: Resolve the id and version of a snapshot to repair
phase: 5
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-105, P5-107]
allowed_paths:
  - packages/sync-core/src/sync/pinned-records.ts
  - packages/sync-core/src/sync/snapshot-target.ts
  - packages/sync-core/src/sync/queue.ts
  - packages/sync-core/test/snapshot-target.test.ts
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

Resolve the id and version of a snapshot to repair.

## Context

- `tasks/QUESTIONS.md` § P5-35 contract questions; Open questions and Log of `P5-35`

## Requirements

1. Recover the exact record id and successor version from verified evidence and the durable local write intent, per `P5-104`; otherwise refuse.

## Acceptance criteria

- [ ] Tests: deleted, refused and purged targets, after a restart, lost id
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-108-snapshot-repair-target.md` passes

## Out of scope

- Server rules and the frozen vectors.

## Open questions

_None._

## Log

### 2027-01-02 — Claude Sonnet 5.6 — Planner

From the P5-35 contract consult (Codex `gpt-6.2-sol`) and the decision in `QUESTIONS.md`.
