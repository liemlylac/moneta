---
id: P0-01
title: Upgrade uuid and vitest; CI on Node 22 LTS
phase: 0
status: done
size: S
risk: low
tier: C
human_review: optional
depends_on: []
allowed_paths:
  - package.json
  - packages/*/package.json
  - apps/*/package.json
  - pnpm-lock.yaml
  - .github/workflows/ci.yml
  - vitest.workspace.ts
  - vitest.config.ts
allow_protected:
  - .github/workflows/ci.yml
verify:
  - pnpm install --frozen-lockfile
  - pnpm test
  - pnpm typecheck
max_diff_lines: 300
roadmap:
  - Upgrade `uuid`, vitest; CI Node 20 → 22 LTS
claimed_by: Claude Opus 5.5
branch: task/P0-01-deps-node22
attempts: 0
---

## Goal

The workspace runs on current major versions of `uuid` and vitest, and CI uses Node 22 LTS, so
Phase 1b starts on a fresh toolchain.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `ROADMAP.md` § Phase 0′
- `.github/workflows/ci.yml`
- `package.json` (`engines`)

## Requirements

1. Bump `uuid` and `vitest` to their latest major in every `package.json` that lists them.
2. Set `node-version: 22` in `.github/workflows/ci.yml` and `engines.node` to `>=22`.
3. Fix only what the upgrade breaks (config or API renames), never a test's assertion.

## Acceptance criteria

- [x] `pnpm test`, `pnpm typecheck`, `pnpm lint` pass locally on Node 22
- [x] `packages/crypto/test/vectors.json` and `vectors.test.ts` are unchanged and green
- [x] `uuidv7()` in `packages/schema` still produces version-7 UUIDs (existing test)
- [x] `scripts/ai/gate.sh tasks/P0-01-deps-node22.md` passes

## Out of scope

- Upgrading `@noble/*` or `@scure/bip39` (P1b-02)
- Any other dependency

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 0).

### 2026-12-14 — Claude Opus 5.5 — Executor

- `uuid` 10/11 → 14.0.3, vitest 2 → 5.1.2, root `engines.node` → `>=22.12` (vitest 5 requires
  `^22.12 || ^24 || >=26`), CI `node-version: 22`.
- vitest 5 needs `vite` ^6.4–8 as a peer; the lockfile had 5.4 hoisted, so `vite@^8.4.2` is now a
  root devDependency.
- `vitest.workspace.ts` is gone in vitest 4+; replaced by a root `vitest.config.ts` with
  `test.projects: ['packages/*']`. As Planner I added `vitest.config.ts` to `allowed_paths`.
- All 59 tests unchanged and green; `vectors.json` untouched. Gate passes.
- Reviewer: check `npx vitest run` at the root still runs all four packages.

### 2026-12-14 — Claude Opus 5.5 — Planner

Merged into `main` with the human's OK (`tasks/QUESTIONS.md` Q11).
