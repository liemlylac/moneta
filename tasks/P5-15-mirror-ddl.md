---
id: P5-15
title: Create the encrypted mirror and rollback tables
phase: 5
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-14, P5-86]
allowed_paths:
  - packages/sync-core/src/local/mirror-ddl.ts
  - packages/sync-core/src/local/mirror-ddl.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/src/local/mirror-ddl.test.ts
  - pnpm -F @moneta/sync-core exec vitest run --root src local/mirror-ddl.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 400
roadmap: []
claimed_by: codex
branch: task/P5-15-mirror-ddl
attempts: 0
---

## Goal

Create the encrypted mirror and rollback tables.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § Client storage
- `docs/crypto-spec.md` § Integrity against a withholding server
- `docs/client-verification.md` § Record pipeline
- `packages/sync-core/tsconfig.json`, `packages/sync-core/vitest.config.ts` and `packages/crypto/src/index.ts`

## Requirements

1. Define versioned SQLite DDL for records_enc, records_rejected, record_versions, cursor, signed evidence and device counter tables.
2. Include every held state, format, prev_hash, nullable seq, and local receipt times.
3. Add a local rejection key for entries lacking parseable IDs or seq.
4. Preserve distinct copies and hashes, isolate by space, and keep this schema free of decrypted columns.
5. Exercise in memory with node:sqlite on CI Node 22 with the SQLite flag when required.
6. Use Node’s built-in node:sqlite for tests only. Run under the workspace Node 22 CI version or a newer compatible runtime. No DB driver imports in domain code.
7. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
8. Add user-scoped tables for the `TrustStore` port of P5-86 (pins, verification evidence, signed revocations and rotations, space kinds, server pins, obligations with their subject, action, chat id and done marker). No per-space clear or resync statement touches them; no column holds a decrypted value.

### npm dependencies

No additional runtime npm dependencies. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [ ] Check schema columns, constraints and indexes via SQLite metadata.
- [ ] Reject duplicate accepted heads, retain two distinct stubs, store malformed rejection without raw input, and reopen without losing guards.
- [ ] Running the per-space resync clear leaves every trust table row; the schema metadata shows no plaintext contact or payload column.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [ ] No cross-module flow changes. Verify the isolated contract in the focused suite.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-15-mirror-ddl.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

The focused command runs with src as Vitest root while the original package config collects only test/. P5-01 adds normal discovery. Work on typed internal inputs only. Leave the v1 stubs and package entry point untouched.

### 2026-12-22 — Claude — Planner (review round 1)

Finding 3 and edge case: depends on P5-14 and on the trust port.

### 2026-12-22 — Claude — Planner (review round 2)

Findings 3 and 4: columns follow the port.
