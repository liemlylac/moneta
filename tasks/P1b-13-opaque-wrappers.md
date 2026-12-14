---
id: P1b-13
title: OPAQUE client/server wrappers
phase: 1b
status: todo
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-01, P1b-02]
allowed_paths:
  - packages/crypto/src/v2/opaque.ts
  - packages/crypto/test/v2/opaque.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/opaque.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/opaque.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 300
roadmap:
  - OPAQUE client/server wrappers
claimed_by:
branch:
attempts: 0
---

## Goal

Password login and the escrow PIN check both use OPAQUE through one wrapper (INVARIANT #2).

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `docs/crypto-spec.md` § Password, § Recovery-key escrow
- `docs/identity-and-auth.md` § Login
- `@serenity-kit/opaque` docs (verify the current API before coding)

## Requirements

1. Wrap registration and login, client and server sides, behind typed functions.
2. `export_key` is not exposed.
3. Key-stretching configuration per P1b-01.

## Acceptance criteria

- [ ] Register then log in succeeds; a wrong password fails
- [ ] The server side never receives the password (API shape test)
- [ ] `scripts/ai/gate.sh tasks/P1b-13-opaque-wrappers.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`
- React Native compatibility (Phase 4 / 1a report)

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).
