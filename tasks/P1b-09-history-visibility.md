---
id: P1b-09
title: History visibility: from-join and all (D18)
phase: 1b
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-08, P1b-08d]
allowed_paths:
  - packages/crypto/src/v2/history.ts
  - packages/crypto/test/v2/history.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/history.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/history.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 500
roadmap:
  - History visibility (D18): `EK`/`HK` per epoch, opening snapshot, balance adjustments, upgrade from-join → all; test that a from-join member cannot decrypt any pre-join version
claimed_by: claude-opus-5.5
branch: task/P1b-09-history-visibility
attempts: 0
---

## Goal

The default `from-join` path: opening snapshot, HK-hidden edits, balance adjustments, upgrade to
`all` — with the guarantee that a from-join member never gets a pre-join key.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `docs/spaces.md` § History visibility
- `docs/crypto-spec.md` § Keyring and epochs

## Requirements

1. Invite with `from-join`: new epoch, joiner gets only `EK_{e+1}`, signed opening snapshot,
   `historyFrom` in the membership record.
2. Edit/delete of a pre-join record while a from-join member exists: version under `HK`,
   adjustment under `EK`.
3. Upgrade to `all` via `key_share`.
4. Balance formula helper shared by both views.

## Acceptance criteria

- [ ] A from-join member cannot decrypt any pre-join version, including edits (INVARIANT #14)
- [ ] Balance seen by a from-join member equals the full-history balance after edits/deletes
- [ ] After upgrade to `all` the member reads full history
- [ ] `scripts/ai/gate.sh tasks/P1b-09-history-visibility.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).

### 2026-12-19 — Claude Opus 5.5 — Planner

`depends_on` gains P1b-08d: P1b-08 was split (see its Log), and the from-join joiner's admission
this ticket builds on is in P1b-08d (which depends on P1b-08b and P1b-08c).
