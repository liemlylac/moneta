---
id: P1b-19
title: End-to-end crypto scenario tests
phase: 1b
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-08e, P1b-09, P1b-10, P1b-11, P1b-12, P1b-14, P1b-17]
allowed_paths:
  - packages/crypto/test/v2/scenario.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/scenario.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/scenario.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 500
roadmap:
  - Scenario tests: register → link 2nd device → wallet → share with B → B verifies A →
claimed_by: claude-opus-5.5
branch: task/P1b-19-scenario-tests
attempts: 0
---

## Goal

One test file that runs the whole Phase 1b story with in-memory key stores.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `ROADMAP.md` § Phase 1b (scenario list)

## Requirements

1. register → link 2nd device → wallet → share with B → B verifies A → revoke B → B cannot read
   new epoch → recover on blank device.
2. Attacks: forged-author record, rolled-back version, server-added member, hidden revocation,
   inflated version, revoked device's later record — each rejected.

## Acceptance criteria

- [ ] Every scenario in the ROADMAP list has a named test
- [ ] `scripts/ai/gate.sh tasks/P1b-19-scenario-tests.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).

### 2026-12-19 — Claude Opus 5.5 — Planner

`depends_on` gains P1b-08e: the "server-added member ignored" and "hidden revocation detected"
scenarios need replay and writer rule 5, which P1b-08 now delivers across P1b-08 … P1b-08e.
