---
id: P1b-10
title: Device revocation records and compromised-device key rotation
phase: 1b
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-05, P1b-08]
allowed_paths:
  - packages/crypto/src/v2/revocation.ts
  - packages/crypto/test/v2/revocation.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/revocation.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/revocation.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 500
roadmap:
  - Device revocation records; `compromised` path rotates UMK/UEK (if the proposal is accepted)
claimed_by:
branch:
attempts: 0
---

## Goal

Cryptographic device revocation; the `compromised` path rotates UMK/UEK and starts new epochs.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `docs/crypto-spec.md` § Device revocation (as decided in P1b-01)

## Requirements

Implement exactly what P1b-01 accepted. If P1b-01 rejected the proposal, set this ticket to
`done` with a Log line saying so.

## Acceptance criteria

- [ ] Records from a revoked device past its cutoff are rejected
- [ ] After a `compromised` rotation, the old UEK cannot open any new epoch key
- [ ] Two conflicting UMK rotations produce a blocking-warning result
- [ ] `scripts/ai/gate.sh tasks/P1b-10-device-revocation.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).
