---
id: P1b-20
title: vectors-v2.json and its test
phase: 1b
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on:
  - P1b-08
  - P1b-08b
  - P1b-08c
  - P1b-08d
  - P1b-08e
  - P1b-15
  - P1b-16
  - P1b-18
  - P1b-19
  - P1b-31
  - P1b-32
  - P1b-33
allowed_paths:
  - packages/crypto/test/vectors-v2.json
  - packages/crypto/scripts/*
  - packages/crypto/test/v2/vectors-v2.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/vectors-v2.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/vectors-v2.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 500
roadmap:
  - `vectors-v2.json`
claimed_by:
branch:
attempts: 0
---

## Goal

Freeze the v2 contract in test vectors (INVARIANT #8: immutable from the end of Phase 1b).

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `docs/crypto-spec.md` § Test vectors
- `packages/crypto/test/vectors.test.ts` (v1 pattern)

## Requirements

1. Deterministic vectors (fixed keys and nonces injected only in the generator) for every
   format: lp, HKDF labels, records, device cert, handle claim, cross-signature, HPKE seal,
   backup blob, escrow blob, pickle, SAS, DPoP thumbprint, SSO nonce, file key wrap.
2. The test reads `test/vectors-v2.json` and checks every vector against the code.
3. Records include the signed `format` field (P1b-33) and a `keyringHead` with `hash` (P1b-32).
4. A keyring fixture (P1b-27 Open question 1): genesis, an add, a remove and a role change with its
   rotation, with the bundles and `epoch` records; plus the round-3 #1 fixtures, a mutual demote of
   the only two admins and a last-admin self-demote (P1b-27 Log, 2026-12-18).

## Acceptance criteria

- [ ] Every format in the list has at least one vector
- [ ] The generator is not part of the runtime API
- [ ] `scripts/ai/gate.sh tasks/P1b-20-vectors-v2.md` passes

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

`depends_on` gains the keyring parts P1b-08 … P1b-08e and the records follow-ups P1b-32 (H2
`keyringHead`) and P1b-33 (`format`), so the freeze covers them; requirements 3–4 added from
P1b-27 Open question 1 and its 2026-12-18 Log.
