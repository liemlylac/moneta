---
id: P1b-11
title: Withholding detection: dev_seq/version accounting, seen, checkpoints
phase: 1b
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-07]
allowed_paths:
  - packages/crypto/src/v2/integrity.ts
  - packages/crypto/test/v2/integrity.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/integrity.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/integrity.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 500
roadmap:
  - Withholding detection: `dev_seq` / `version` accounting, stubs, `seen`, checkpoints (if accepted)
claimed_by: Claude Opus 5.5
branch: task/P1b-11-withholding-detection
attempts: 0
---

## Goal

Clients detect a server that hides records, rolls back a version or hides a revocation.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `docs/crypto-spec.md` § Integrity against a withholding server (as decided in P1b-01)

## Requirements

Implement exactly what P1b-01 accepted, as pure functions over a space's held records and
stubs. If rejected, set this ticket to `done` with a Log line saying so.

## Acceptance criteria

- [ ] A missing `(device, dev_seq)` marks the space incomplete
- [ ] A version n without a version n − 1 present is rejected (inflation test)
- [ ] A record referencing an unknown `keyringHead` blocks writing
- [ ] `scripts/ai/gate.sh tasks/P1b-11-withholding-detection.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).
