---
id: P5-89
title: Spec the rules for id collisions, stale rows and author discovery
phase: 5
status: review
size: S
risk: high
tier: A
human_review: required
depends_on: [P5-32]
allowed_paths:
  - docs/crypto-spec.md
  - docs/client-verification.md
  - docs/client-api.md
allow_protected: [docs/crypto-spec.md, docs/client-verification.md, docs/client-api.md]
verify:
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json
max_diff_lines: 120
roadmap: []
claimed_by: codex
branch: task/P5-89-spec-evidence-rules
attempts: 0
---

## Goal

The spec states the four rules the human approved on 2026-12-26.

## Context

- `tasks/QUESTIONS.md` § Decided without the human, entry of 2026-12-26
- `docs/crypto-spec.md` § Keyring and epochs (withdrawal), § Record format, § Integrity rule 6
- `docs/client-verification.md` § Record pipeline step 2
- `docs/client-api.md` § Directory and backup

## Requirements

1. Withdrawal bullet: which version 1 a later version follows, as decided in P1b-45.
2. Record format: a stale row is the highest verified readable copy below an unreadable winner. It depends only on the held evidence, not on the arrival order. A verified deletion or a hidden winner leaves no stale row.
3. Integrity rule 6: the `seen` of a closing checkpoint lists every device of the removed users for which the writer holds verified evidence, revoked or not. Rule 4 still leaves out revoked devices of current members.
4. Record pipeline step 2: "fetch it once" is one lookup over the own user, the users named by the `epoch` records of the space and the listed members. The names are hints.
5. Directory: the server keeps the directory of a user, with every certificate, rotation and revocation, as long as a space holds a record of one of their devices, also after the account is closed.
6. Change no other rule. When a rule contradicts existing text, set the ticket `blocked` and name both places.

## Acceptance criteria

- [x] Each rule is written once, in the section named above, and the others link to it
- [x] No signed field, AAD field or vector changes
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-89-spec-evidence-rules.md` passes

## Out of scope

- Code
- Existing tests and the frozen vectors

## Log

### 2026-12-26 — Claude Opus 5.6 — Planner

Writes down the decisions of 2026-12-26 for P1b-45, P5-27, P5-29 and P5-48.

### 2026-12-30 — Claude Opus 5.6 — Orchestrator (answered by the human)

Requirement 3 changed: revoked devices of a removed user are listed too.

### 2026-12-30 — Codex — Executor

Documented P1b-45 collision precedence, deterministic stale rows, closing checkpoints,
author discovery and directory retention. Applied the December 30 decision to removed
users only. Retaining historical certificates leaves post-rotation admission unchanged.
Spec only, no executable branches to mutate. Fixed Prettier formatting on the first pass.
Scope, formatting and frozen-vector comparison passed. Full gate left to the committer.

### 2026-12-30 — Claude Sonnet 5.6 — Review: APPROVE

The five rules match the ticket, each is written once and linked, and no signed field or vector changes. The APPROVE stands in
for `human_review`.
