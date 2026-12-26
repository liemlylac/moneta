---
id: P5-27
title: Reverify the mirror and rebuild disposable views
phase: 5
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-24, P5-26]
allowed_paths:
  - packages/sync-core/src/sync/rebuild.ts
  - packages/sync-core/test/rebuild.test.ts
  - packages/sync-core/test/e2e/rebuild.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/rebuild.test.ts && test -s packages/sync-core/test/e2e/rebuild.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/rebuild.test.ts test/e2e/rebuild.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by: codex
branch: task/P5-27-rebuild
attempts: 0
---

## Goal

Reverify the mirror and rebuild disposable views.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § Client storage
- `docs/client-verification.md` § Record pipeline
- `docs/crypto-spec.md` § Record format
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-24`, `P5-26` before starting.

## Requirements

1. Implement rebuildDerived(spaceId) through the original verifier using stored signed evidence, without a network dependency.
2. Re-run on key arrival, schema or format upgrade and drift.
3. Reconstruct membership, pending and stale states.
4. Stage and swap only the requested space.
5. Detect a concurrent mirror change before publishing and prevent stale results after failure.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Drop the views and compare replay with live application including tampered bytes, signed deletion, future-format and key arrival.
- [ ] Simulate a concurrent commit and verify the other space remains visible.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-27-rebuild.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.
