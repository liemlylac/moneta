---
id: P1b-40
title: Replace balance adjustments by versioned opening snapshots in schema and history
phase: 1b
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-34, P1b-37]
allowed_paths:
  - packages/schema/src/payload.ts
  - packages/schema/src/index.ts
  - packages/schema/test/payload-signs.test.ts
  - packages/schema/test/payload-v2.test.ts
  - packages/schema/test/snapshot-versions.test.ts
  - packages/schema/test/e2e/wallet-roundtrip.test.ts
  - packages/crypto/src/history.ts
  - packages/crypto/src/index.ts
  - packages/crypto/test/history.test.ts
  - packages/crypto/test/snapshot-versions.test.ts
  - packages/sync-core/src/local/derived-ddl.ts
  - packages/sync-core/src/local/derived-ddl.test.ts
allow_protected:
  - packages/schema/test/payload-signs.test.ts
  - packages/schema/test/payload-v2.test.ts
  - packages/schema/test/e2e/wallet-roundtrip.test.ts
  - packages/crypto/test/history.test.ts
  - packages/sync-core/src/local/derived-ddl.test.ts
verify:
  - test -s packages/crypto/test/snapshot-versions.test.ts && test -s packages/schema/test/snapshot-versions.test.ts
  - pnpm -F @moneta/crypto exec vitest run --passWithNoTests=false
  - pnpm -F @moneta/schema exec vitest run --passWithNoTests=false
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json
max_diff_lines: 700
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P1b-40-versioned-opening-snapshot
attempts: 0
---

## Goal

The payload schemas and `history.ts` follow `docs/spaces.md` § Snapshot selection and cutoff.

## Context

- `AGENTS.md` — INVARIANTS #2, #4, #6, #8, #14, #27
- `docs/spaces.md` § Snapshot selection and cutoff, § Wallet payloads; `docs/crypto-spec.md` § Record kinds
- `packages/crypto/src/history.ts`, `packages/schema/src/payload.ts`, `packages/sync-core/src/local/derived-ddl.ts`
- `tasks/P5-34-snapshot-rules.md` § Decisions

## Requirements

1. `opening_snapshot` names its member and `historyFrom`, holds `cut`, `config` and the balances sealed per
   recipient (HPKE, a new label, a version marker), as the spec writes them. `balance_adjustment` is removed.
2. `history.ts`: `buildEdit` writes only the hidden version; a builder for version 1 and one for later
   versions with the writer's preconditions; acceptance per rules 1, 3 and 5 as pure functions.
3. A reader's result names confirmed and unconfirmed separately from the amounts.
4. No existing encoding or vector changes. Existing tests change only where they cover adjustments or the old
   payload; list each in the Log.

## Acceptance criteria

- [ ] The worked examples of the spec subsection pass, in any arrival order
- [ ] A later from-join member cannot open an earlier member's balances
- [ ] Two concurrent hidden edits, an old-epoch write found late, a note-only edit and a deletion all end confirmed
- [ ] A version by a non-admin or a from-join admin is refused
- [ ] Unit tests cover every new or changed export, failure paths included
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-40-versioned-opening-snapshot.md` passes

## Out of scope

- When the client writes a version (P5-35), UI.

## Open questions

_None._

## Log

### 2026-12-23 — Claude — Planner

From the P5-34 decision round.

### 2026-12-23 — Claude Opus 5.6 — Planner

From P5-34: a from-join admin is refused for later versions only, because a from-join inviter still signs version 1.
Cover EC-288 with a test (a purged deletion of a listed id must not end confirmed with the old amount); block with
options if the spec text lets it. The new HPKE label `moneta:opening-balance:v2` has no known-answer vector; it
needs its own ticket after this one and before the Phase 1b freeze.

### 2026-12-23 — Orchestrator (from the P5-34 review)

P5-34 now decides: no purge hint for deletions while a from-join member exists; a record whose version 1 is not held is
pre-join (`HK`), so the origin epoch passed to `editKeyClass` must be able to say "unknown"; a readable copy of a listed
id never counts; the sealed balances are padded to 256 bytes. Test each. EC-99 lies on the same path: close it here.
Fix the three `ROADMAP.md` lines that still name balance adjustments, if this ticket may edit that file.

Wording left open by the last P5-34 review, to follow in code and correct in the next spec ticket: a readable copy of a
listed id never replaces _or adds_ a config entry; the version-1 rule does not apply to `checkpoint` (always `EK`).
