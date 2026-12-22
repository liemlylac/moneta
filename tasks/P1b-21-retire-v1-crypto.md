---
id: P1b-21
title: Retire v1 crypto; export v2 from packages/crypto
phase: 1b
status: in-progress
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

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).
