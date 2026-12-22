---
id: P5-11
title: Index verified chain links without accepting equivocation
phase: 5
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: []
allowed_paths:
  - packages/sync-core/src/local/chain.ts
  - packages/sync-core/src/local/chain.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/src/local/chain.test.ts
  - pnpm -F @moneta/sync-core exec vitest run --root src local/chain.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-11-chain
attempts: 0
---

## Goal

Index verified chain links without accepting equivocation.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/client-verification.md` § Record pipeline
- `docs/crypto-spec.md` § Integrity against a withholding server
- `packages/sync-core/tsconfig.json`, `packages/sync-core/vitest.config.ts` and `packages/crypto/src/index.ts`

## Requirements

1. Implement indexLinks(spaceId, links) for authenticated ChainLink evidence.
2. Use recordHash and checkChainLink from @moneta/crypto.
3. Match row and stub by signed content.
4. Compare both adjacent links whenever a gap fills, keep the first trusted copy on conflict, return device and offending references for W9.
5. Leave missing links to integrity accounting.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Use real signed byte fixtures from `@moneta/crypto` with MemoryKeyStore. The unit under test receives typed evidence only. P5-24 covers integration into the pipeline.

### npm dependencies

Use `@moneta/crypto`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Test reverse arrival, duplicate copies, conflicting devSeq, wrong predecessor, invalid genesis prevHash and equal device counters in distinct spaces.
- [x] A huge gap uses bounded space.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] No cross-module flow changes. Verify the isolated contract in the focused suite.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-11-chain.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

The focused command runs with src as Vitest root while the original package config collects only test/. P5-01 adds normal discovery. Work on typed internal inputs only. Leave the v1 stubs and package entry point untouched.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Added `local/chain.ts` (`indexLinks`) and 13 tests. Gate passes on the first run; each branch was
broken once and a test failed each time.

Spec readings for the reviewer:

- One copy is one `record_hash` (every signed field), so a row, its stub and two signatures of the
  same content are duplicates.
- "First trusted" is input order: the caller passes held links before new ones. A link that
  conflicts with a held neighbour is offending even when it is the earlier `dev_seq` (it filled a
  gap). Only an equivocating device can cause this, and readers with another arrival order may keep
  the other branch; all of them report the device.
- An offending link is not indexed and later links are judged against the kept copy only.
- A link of another space throws `malformed` (as `assessSpace` does). So does `dev_seq` 1 with a
  non-zero `prev_hash`: crypto rejects that header at authentication, so it cannot be
  authenticated evidence. Rule 3 also calls it a mismatch; P5-24 should note that such a record
  surfaces as `malformed`, not W9.
- Purge floors need no input here: only neighbours that are both held are compared.
