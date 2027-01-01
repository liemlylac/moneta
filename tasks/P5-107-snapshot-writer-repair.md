---
id: P5-107
title: Sign snapshot repairs and require the confirmed view from a from-join inviter
phase: 5
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-104]
allowed_paths:
  - packages/crypto/src/history.ts
  - packages/crypto/src/index.ts
  - packages/crypto/test/snapshot-repair.test.ts
allow_protected: []
verify:
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json
  - pnpm -F @moneta/crypto exec vitest run --passWithNoTests=false
  - pnpm typecheck
max_diff_lines: 600
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Sign snapshot repairs and require the confirmed view from a from-join inviter.

## Context

- `tasks/QUESTIONS.md` § P5-35 contract questions; Open questions and Log of `P5-35`

## Requirements

1. `buildSnapshotUpdate` (or a repair entry point sharing all its signing checks) accepts a verified deleted, refused or purged target per `P5-104`.
2. Every from-join snapshot write, repair included, requires both own-view confirmation flags, bound to the admission and cut.

## Acceptance criteria

- [ ] Tests: deletion repair, refused version 1 and later repair, no previous config, mismatched admission, demoted inviter, UEK rotation, size limit, unconfirmed view
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-107-snapshot-writer-repair.md` passes

## Out of scope

- Server rules and the frozen vectors.

## Open questions

_None._

## Log

### 2027-01-02 — Claude Sonnet 5.6 — Planner

From the P5-35 contract consult (Codex `gpt-6.2-sol`) and the decision in `QUESTIONS.md`.
