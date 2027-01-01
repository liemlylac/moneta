---
id: P3-66
title: Implement email OPAQUE login exchange
phase: 3
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-56, P3-57, P3-62, P3-63]
allowed_paths:
  - apps/api/src/auth/login-service.ts
  - apps/api/test/auth/login-service.test.ts
allow_protected: []
verify:
  - test -s apps/api/test/auth/login-service.test.ts
  - pnpm -F @moneta/api exec vitest run test/auth/login-service.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
max_diff_lines: 450
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Implement email OPAQUE login exchange. This is part of ROADMAP Phase 3c.

## Context

- `AGENTS.md` — INVARIANTS
- `ROADMAP.md` — Phase 3c
- `docs/identity-and-auth.md` § Email + password (OPAQUE)
- `docs/client-api.md` § Auth
- `packages/crypto/src/opaque.ts`

## Requirements

1. Implement loginStart/loginFinish with canonical email lookup and real OPAQUE; unknown, incomplete or no-password accounts receive the fake response with stable server-secret-derived credential identifier and the same shape and handling. No account identity leaves start.
2. Store purpose/key-bound, expiring one-use exchange state; finish authenticates only a real live account with current credential version before session issuance, using the credential-version predicate on family creation from P3-59. Refuse withdrawn proof keys and return uniform unauthorized on failed exchange.

## Acceptance criteria

- [ ] Unit tests cover unknown and unavailable credentials, incorrect password, expired/mismatched/used state, credential change and withdrawn device.
- [ ] Integration performs actual OPAQUE client login using a stored registration and verifies a valid session; fake answer has the same protocol shape and never yields a session.
- [ ] Unit tests cover every new export and its failure paths.
- [ ] Existing tests and immutable vectors are unchanged.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-66-opaque-login.md` passes.

## Out of scope

Password change/reset and controller wiring. SSO (3c′), escrow endpoints (3c″), and subsequent ROADMAP phases.

## Open questions

_None._

## Log

### 2026-12-31 — Codex — Planner

Created from the v2 design, protocol registry and current Phase 3a/3b implementation.
