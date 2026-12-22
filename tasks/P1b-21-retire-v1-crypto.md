---
id: P1b-21
title: Retire v1 crypto; export v2 from packages/crypto
phase: 1b
status: blocked
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-20, P1b-35]
allowed_paths:
  - packages/crypto/src/*
  - packages/crypto/test/*
  - packages/sync-core/*
  - packages/observability/src/*
allow_protected:
  - packages/crypto/test/vectors.json
  - packages/crypto/test/*
verify:
  - pnpm test
  - pnpm typecheck
  - pnpm lint
max_diff_lines: 700
roadmap:
  - Upgrade `@noble/*` 1 → 2 and `@scure/bip39`; retire the v1 code and `vectors.json` together
claimed_by: Claude Opus 5.5
branch: task/P1b-21-retire-v1-crypto
attempts: 0
---

## Goal

The package exposes only v2, through its single `src/index.ts`; v1 code and `vectors.json`
are removed together (no user data exists).

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Test vectors
- `ROADMAP.md` § What exists today
- `packages/observability/src/redact.ts` (allow-list gains `space_id`, `epoch`,
  `author_device_id`)

## Requirements

1. Move `src/v2/*` to `src/`, delete v1 modules, `vectors.json`, `vectors.test.ts` and the v1
   `scenario.test.ts`.
2. `src/index.ts` exports the v2 API only.
3. Update `packages/sync-core` imports so the workspace typechecks.
4. Observability allow-list per INVARIANT #3 (v2 form).

## Acceptance criteria

- [ ] `pnpm test`, `pnpm typecheck`, `pnpm lint` green across the workspace
- [ ] `vectors-v2.json` unchanged and green
- [ ] `scripts/ai/gate.sh tasks/P1b-21-retire-v1-crypto.md` passes

## Out of scope

- New behaviour
- Changing `vectors-v2.json`

## Open questions

### Q1 — the ticket does not fit `max_diff_lines: 700`; how to split?

Measured on `develop` d264e0e (no code changed yet):

- Deleting v1 (`src/{types,keys,wallet,records,files,recovery}.ts`, `vectors.json`,
  `vectors.test.ts`, v1 `scenario.test.ts`): **651 lines** removed.
- Moving `src/v2/*` → `src/` rewrites **210 import lines** across 44 files in `test/v2/**`
  (`../../src/v2/…` → `../../src/…`, or `../src/…` if the tests move too): ~420 diff lines.
  Git rename detection makes the file moves themselves free; the path rewrites are not.
- Total ≈ 1 080 lines + index/observability edits, well over 700.

- **(A) Split in two tickets.**
  - P1b-21 (this ticket, rescoped): "Delete the v1 modules, `vectors.json`, `vectors.test.ts`
    and v1 `scenario.test.ts`; `src/index.ts` re-exports `./v2/index.js` flat (v2 API only) and
    keeps `export * as v2` as an alias of the same module so `apps/demo` compiles unchanged;
    observability allow-list per Q2." Estimated ≈ 680 lines.
  - P1b-21b (new, depends on P1b-21, `allowed_paths` adds `apps/demo/*`): "Move `src/v2/*` →
    `src/` and `test/v2/*` → `test/` (paths only, no behaviour change, `vectors-v2.json`
    byte-identical); drop the `v2` namespace alias and migrate `apps/demo` to flat imports."
    Estimated ≈ 500 lines, purely mechanical.
- **(B) Raise this ticket's `max_diff_lines` to 1 200** and do both in one diff (also add
  `apps/demo/*` to `allowed_paths`, see Q3). One review, but ~60 % of the diff is deletions and
  path rewrites the reviewer has to wade through.

### Q2 — observability allow-list vs the existing test

Requirement 4 says the allow-list gains `space_id`, `epoch`, `author_device_id`. But
`packages/observability/test/redact.test.ts` ("keeps exactly the six permitted fields") asserts
`Object.keys(redactContext(<six v1 fields>))` equals `SAFE_LOG_FIELDS`; adding any field to
`SAFE_LOG_FIELDS` fails it, and that test is outside `allowed_paths` (and existing tests may not be
edited).

- **(A)** Add `packages/observability/test/*` to `allow_protected` and `allowed_paths`; rule text:
  "`SAFE_LOG_FIELDS` = `record_id, space_id, seq, epoch, device_id, author_device_id, timestamp`
  plus the v1 `wallet_id, key_version` until Phase 2b retires `packages/schema`; the test lists all
  nine." (Or drop the v1 pair if no v1 code logs remain — reviewer's call.)
- **(B)** Move requirement 4 out of this ticket into the Phase 2b ticket that replaces
  `packages/observability` (AGENTS.md § Transition lists it as still v1); rule text: "Observability
  keeps the v1 six-field allow-list until Phase 2b; v2 code must not log `space_id`/`epoch`/
  `author_device_id` before then."

### Q3 — `apps/demo` imports `{ v2 } from '@moneta/crypto'`

`apps/demo/src/flow.ts` (53 uses) and `apps/demo/test/flow.test.ts` (11 uses) were added after
this ticket was written and are outside `allowed_paths`. Removing the `v2` namespace breaks
`pnpm typecheck`.

- **(A)** Keep `export * as v2 from './index.js'`-style alias of the v2 API in `src/index.ts` for
  now (still "v2 API only"), and remove it in P1b-21b together with the demo migration.
- **(B)** Add `apps/demo/*` to this ticket's `allowed_paths` and migrate the demo here.

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).

### 2026-12-22 — Claude Opus 5.5 — Executor

Claimed on `task/P1b-21-retire-v1-crypto` from `develop` d264e0e. Before writing code, measured
the diff: v1 deletions alone are 651 lines and the `src/v2` → `src` move rewrites 210 test import
lines, so the ticket cannot pass the gate's `max_diff_lines: 700`. Per the session protocol, set
`blocked` and proposed a split (Q1) instead of cutting corners. Also found two scope conflicts the
ticket predates: the observability test pins the six v1 log fields (Q2), and `apps/demo` uses the
`v2` namespace export (Q3). `@noble/*` 2.x and `@scure/bip39` 2.x are already in
`packages/crypto/package.json` (P1b-02), so the upgrade half of the ROADMAP line needs no work here.
No code changed; `vectors-v2.json` untouched. Gate not run (nothing to gate).
