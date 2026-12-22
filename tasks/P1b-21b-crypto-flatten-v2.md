---
id: P1b-21b
title: Move crypto v2 to src/ and drop the v2 namespace
phase: 1b
status: review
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
  - test ! -d packages/crypto/test/v2
  - git diff --quiet develop -- packages/crypto/test/vectors-v2.json
  - pnpm test
  - pnpm typecheck
  - pnpm lint
max_diff_lines: 800
roadmap: []
claimed_by: Claude Opus 5.5
branch: task/P1b-21b-crypto-flatten-v2
attempts: 1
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
3. Migrate `apps/demo` (`src/flow.ts`, `test/flow.test.ts`) off the removed alias; `import * as v2
from '@moneta/crypto'` is fine and keeps the diff small.
4. In `test/index.test.ts`, drop `encryptFile` / `decryptFile` from the v1-only list: they are also
   the v2 `files.ts` names and would break the test when `files` gets a root export.
5. `packages/crypto/test/vectors-v2.json` stays byte-identical and its test green (INVARIANT #8);
   if any move would change it, stop and set blocked.

## Acceptance criteria

- [x] No `src/v2` or `test/v2` directory; no `v2` namespace export
- [x] `vectors-v2.json` byte-identical (`git diff develop -- packages/crypto/test/vectors-v2.json` empty)
- [x] `scripts/ai/gate.sh tasks/P1b-21b-crypto-flatten-v2.md` passes

## Out of scope

- Any behaviour, API rename or new test logic.

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner

Created by splitting P1b-21 (Q1 → A). Updated after the P1b-21 review: mechanical verify for
`vectors-v2.json` and `test/v2`, limit 800, demo may use a namespace import, Req 5.

### 2026-12-22 — Claude Opus 5.5 — Executor

Done. `git mv` of every file in `src/v2/` → `src/` and `test/v2/` → `test/` (fixtures and `e2e/`
included); the old root `src/index.ts` (re-export + `v2` alias) was removed and `src/v2/index.ts`
took its place, so the flat API is the former v2 index unchanged. Import paths rewritten only:
`../../src/v2/` → `../src/`, `../../../src/v2/` → `../../src/`, `../../scripts/` → `../scripts/`,
`new URL('../vectors-v2.json')` → `./vectors-v2.json`, and `scripts/vectors-v2.ts` imports
`../src/`. Prettier re-joined two shortened import lines (`records.test.ts`, `records-stub.test.ts`).
`apps/demo` uses `import * as v2 from '@moneta/crypto'` (Req 3). `test/index.test.ts`: removed the
two tests that compared the root to `src/v2/index.ts` and the alias test, replaced them with one
"has no `v2` namespace export" check, and dropped `encryptFile` / `decryptFile` from the v1-only
list (Req 4). `vectors-v2.json` is byte-identical to `develop` (cmp) and its test is green;
crypto suite 44 files / 483 tests pass.

Gate: attempt 1 failed (missed the `../../scripts/` import in two tests; prettier on two files),
attempt 2 passed. Diff 541 lines (limit 800). Reviewer: check the `index.test.ts` rewrite is the
only non-path change; older tickets in `tasks/` still cite `src/v2/` paths (historical, untouched).
