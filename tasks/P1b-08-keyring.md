---
id: P1b-08
title: Space keyring: epochs, membership records, revoke
phase: 1b
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-06, P1b-07]
allowed_paths:
  - packages/crypto/src/v2/keyring.ts
  - packages/crypto/test/v2/keyring.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/keyring.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/keyring.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 500
roadmap:
  - Space keyring: epoch creation, member add/remove records (D5, D15), linked-space membership
claimed_by:
branch:
attempts: 0
---

## Goal

Membership and epoch keys as signed records (D5); revoke = new epoch, O(members).

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `docs/crypto-spec.md` § Keyring and epochs
- `docs/spaces.md` § Spaces

## Requirements

1. Create a space's first epoch; add a member; remove a member (new epoch sealed to the rest).
2. Rebuild the member list and key set from records alone; ignore a membership record not
   signed by an admin device.
3. Never seal to a UEK that is not signed by a known UMK (INVARIANT #13).
4. Linked chat space receives the same membership change in the same operation.

## Acceptance criteria

- [ ] A removed member cannot open any record of the new epoch
- [ ] A member added by an unsigned or non-admin record is ignored (server-added member test)
- [ ] Sealing to an unsigned UEK throws
- [ ] `scripts/ai/gate.sh tasks/P1b-08-keyring.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).
