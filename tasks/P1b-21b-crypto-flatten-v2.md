---
id: P1b-21b
title: Move crypto v2 to src/ and drop the v2 namespace
phase: 1b
status: todo
size: M
risk: medium
tier: A
human_review: required
depends_on: [P1b-21]
allowed_paths:
  - packages/crypto/src/*
  - packages/crypto/test/*
  - packages/crypto/scripts/*
  - apps/demo/*
  - tasks/P1b-21b-crypto-flatten-v2.md
allow_protected:
  - packages/crypto/test/*
  - apps/demo/test/*
verify:
  - test ! -d packages/crypto/src/v2
  - pnpm test
  - pnpm typecheck
  - pnpm lint
max_diff_lines: 700
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

`packages/crypto` has one flat v2 API: `src/v2/*` lives in `src/`, `test/v2/*` in `test/`, and
the `v2` namespace alias is gone, with `apps/demo` importing flat names. Paths only — no behaviour
change.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always), especially #2 and #8
- `tasks/P1b-21-retire-v1-crypto.md` (Log: why this was split out)
- `packages/crypto/src/index.ts`, `packages/crypto/scripts/vectors-v2.ts`, `apps/demo/src/flow.ts`

## Requirements

1. `git mv packages/crypto/src/v2/* packages/crypto/src/` and `test/v2/*` → `test/`; rewrite
   import paths only.
2. `src/index.ts` exports the API flat; remove `export * as v2`.
3. Migrate `apps/demo` (`src/flow.ts`, `test/flow.test.ts`) from `v2.x` to flat imports.
4. `packages/crypto/test/vectors-v2.json` stays byte-identical and its test green (INVARIANT #8);
   if any move would change it, stop and set blocked.

## Acceptance criteria

- [ ] No `src/v2` or `test/v2` directory; no `v2` namespace export
- [ ] `vectors-v2.json` byte-identical (`git diff develop -- packages/crypto/test/vectors-v2.json` empty)
- [ ] `scripts/ai/gate.sh tasks/P1b-21b-crypto-flatten-v2.md` passes

## Out of scope

- Any behaviour, API rename or new test logic.

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner

Created by splitting P1b-21 (Q1 → A).
