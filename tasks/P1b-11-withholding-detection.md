---
id: P1b-11
title: Withholding detection: dev_seq/version accounting, seen, checkpoints
phase: 1b
status: review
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

- [x] A missing `(device, dev_seq)` marks the space incomplete
- [x] A version n without a version n − 1 present is rejected (inflation test)
- [x] A record referencing an unknown `keyringHead` blocks writing
- [x] `scripts/ai/gate.sh tasks/P1b-11-withholding-detection.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`

## Open questions

- Non-blocking, for the spec owner: rule 3 rejects version n without n − 1, but rule 2/7 purge
  stubs after 90 days, so a fresh device would reject a live record whose older stub was purged.
  Implemented strictly as written (fail-safe); the spec may need a floor rule for versions.

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).

### 2026-12-15 — Claude Opus 5.5 — Executor

Added `src/v2/integrity.ts`: pure functions over a space's verified records and stubs —
`assessSpace` (dev_seq gaps as ranges incl. `seen` refs, floors, equivocation, inflation,
missing `keyringHead`, newest epoch), `writeAllowed` (rule 5), `purgeFloors`, and checkpoint
helpers `seenFor`, `completeFloors`, `checkpointDue`. Decisions: a `keyringHead` counts as held
only via a full record at that version or newer (a stub does not); records nobody can open still
count for accounting; gaps are ranges so a hostile `seen` cannot exhaust memory. Gate passed
first run. Reviewer: check the open question and the `keyringHead` "version or newer" reading.
