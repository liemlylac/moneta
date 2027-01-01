---
id: P3-61
title: Verify request proofs with nonce and shared replay protection
phase: 3
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-54, P3-58]
allowed_paths:
  - apps/api/src/auth/dpop-request.ts
  - apps/api/test/auth/dpop-request.test.ts
allow_protected: []
verify:
  - test -s apps/api/test/auth/dpop-request.test.ts
  - pnpm -F @moneta/api exec vitest run test/auth/dpop-request.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Verify request proofs with nonce and shared replay protection. This is part of ROADMAP Phase 3c.

## Context

- `AGENTS.md` — INVARIANTS
- `ROADMAP.md` — Phase 3c
- `docs/identity-and-auth.md` § DPoP
- `docs/client-api.md` § Conventions
- `docs/configuration.md` § server, sessions
- `apps/api/src/request-context/hooks.ts`, `packages/crypto/src/dpop.ts`

## Requirements

1. Use the crypto verifier and configured clock skew; derive the expected method and external target from the configured public API base and actual request route, never trust arbitrary forwarded authority. Handle proof-only and access-token proof contexts explicitly.
2. Require valid server nonce and atomic JTI admission via P3-57/58; expiry must cover the entire accepted proof window. Return the catalogue nonce challenge with a fresh server nonce and proper header when required. Expose only verified proof identity to downstream services.

## Acceptance criteria

- [ ] Unit cases cover invalid proof, wrong key/method/target/access binding, stale or missing nonce, expiration and shared-store failure.
- [ ] Integration uses real client proof generation and two verifier instances sharing state; one admission per proof and a fresh proof following challenge succeeds.
- [ ] Unit tests cover every new export and its failure paths.
- [ ] Existing tests and immutable vectors are unchanged.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-61-dpop-request-verifier.md` passes.

## Out of scope

Session-family checks and HTTP controller assembly. SSO (3c′), escrow endpoints (3c″), and subsequent ROADMAP phases.

## Open questions

_None._

## Log

### 2026-12-31 — Codex — Planner

Created from the v2 design, protocol registry and current Phase 3a/3b implementation.
