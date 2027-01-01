---
id: P3-54
title: Expose server OPAQUE and DPoP verification through crypto
phase: 3
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-41, P1b-16, P5-79]
allowed_paths:
  - packages/crypto/src/index.ts
  - packages/crypto/src/dpop.ts
  - packages/crypto/src/opaque.ts
  - packages/crypto/test/server-auth-surface.test.ts
allow_protected: []
verify:
  - test -s packages/crypto/test/server-auth-surface.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/server-auth-surface.test.ts --passWithNoTests=false
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 300
roadmap: []
claimed_by: codex
branch: task/P3-54-auth-crypto-exports
attempts: 0
---

## Goal

Expose server OPAQUE and DPoP verification through crypto. This is part of ROADMAP Phase 3c.

## Context

- `AGENTS.md` — INVARIANTS
- `ROADMAP.md` — Phase 3c
- `docs/identity-and-auth.md` § Email + password (OPAQUE), DPoP
- `docs/crypto-spec.md` § Password, Primitives
- `packages/crypto/src/opaque.ts`, `dpop.ts`, `index.ts`

## Requirements

1. Expose the existing server OPAQUE functions (setup, registration response, login start and finish), OpaqueError, and DPoP verification types and function via the package entry point.
2. Support configured proof clock skew in both time directions while preserving existing verifier defaults for callers. Keep the existing proof signature and thumbprint algorithms. Expose setup validation using the existing OPAQUE library; use a real registration response to exercise validity if no dedicated parser is available.

## Acceptance criteria

- [ ] Public entry-point tests perform a real OPAQUE registration/login and check a failed login.
- [ ] A real signed DPoP proof verifies with the configured time bounds including the boundary; malformed proof and incompatible expectations fail. This exercises the crypto-to-server-facing contract.
- [ ] Unit tests cover every new export and its failure paths.
- [ ] Existing tests and immutable vectors are unchanged.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-54-auth-crypto-exports.md` passes.

## Out of scope

Token issuance and API wiring. SSO (3c′), escrow endpoints (3c″), and subsequent ROADMAP phases.

## Open questions

_None._

## Log

### 2026-12-31 — Codex — Planner

Created from the v2 design, protocol registry and current Phase 3a/3b implementation.
