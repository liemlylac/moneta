---
id: P5-17
title: Link the shared transport contracts once
phase: 5
status: review
size: S
risk: low
tier: B
human_review: optional
depends_on: [P5-01, P2b-10]
allowed_paths:
  - packages/sync-core/package.json
  - packages/sync-core/test/client-protocol.test.ts
  - pnpm-lock.yaml
allow_protected: []
verify:
  - test -s packages/sync-core/test/client-protocol.test.ts
  - pnpm install --offline --frozen-lockfile
  - pnpm -F @moneta/sync-core exec vitest run test/client-protocol.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 190
roadmap: []
claimed_by: Claude Opus 5.6
branch: task/P5-17-client-protocol
attempts: 0
---

## Goal

Link the shared transport contracts once.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § Cursor, Pull and Record entries
- `docs/sync-protocol.md` § Push and Push result
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-01`, `P2b-10` before starting.

## Requirements

1. Add @moneta/protocol via workspace:* to sync-core, regenerate the lock offline and test root access to PullPage, parsePullEntry, PushResult, codecs and the four registered sync/messages endpoints.
2. Leave all other manifests and DTOs alone.
3. Import only package roots in the dependency test. Keep the client implementation untouched.

### npm dependencies

Use `@moneta/protocol`, `@moneta/crypto`, `@moneta/schema`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use `workspace:*` for local packages, match existing locked versions and regenerate with `pnpm install --offline --no-frozen-lockfile`.

## Acceptance criteria

- [x] A malformed entry does not invalidate a valid page and an invalid page fails.
- [x] Verify frozen offline install and all four endpoint IDs.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] No cross-module flow changes. Verify the isolated contract in the focused suite.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-17-client-protocol.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Serialize lockfile updates with other workspace setup tickets, including P2b, P3 and P4. Regenerate offline on the merged base. Stop and report any cache miss.

### 2026-12-22 — Claude Opus 5.6 — Executor

Added the workspace dependency and a test that imports the package root. The lockfile gains only that link.
