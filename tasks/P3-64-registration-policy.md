---
id: P3-64
title: Gate email registration to the supported slice configuration
phase: 3
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-20, P3-48, P3-39]
allowed_paths:
  - apps/api/src/auth/registration-policy.ts
  - apps/api/test/auth/registration-policy.test.ts
allow_protected: []
verify:
  - test -s apps/api/test/auth/registration-policy.test.ts
  - pnpm -F @moneta/api exec vitest run test/auth/registration-policy.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
max_diff_lines: 300
roadmap: []
claimed_by: codex
branch: task/P3-64-registration-policy
attempts: 0
---

## Goal

Gate email registration to the supported slice configuration. This is part of ROADMAP Phase 3c.

## Context

- `AGENTS.md` — INVARIANTS
- `ROADMAP.md` — Phase 3c
- `docs/configuration.md` § registration, terms, password
- `docs/client-api.md` § Auth
- `apps/api/src/config/schema.ts`, `sections/registration.ts`
- `ROADMAP.md` — 3c, 3i

## Requirements

1. Enforce password and registration enabled, allowed email policy, and required terms at start and recheck applicable policy at finish. Use canonical email validation and protocol DTOs.
2. The slice supports verification off with hide_email_in_use off. Deny registration when email verification or hiding requires an unimplemented flow; never silently disable a configured security check. Deny token-only, CAPTCHA and attestation-required modes until their actual checks are implemented; registration-token management and rate limiting belong to 3i.

## Acceptance criteria

- [x] Unit policy tests cover enabled/disabled, allowed email, terms and unsupported configuration combinations.
- [x] Integration with parsed YAML config and shared request DTO verifies that unsupported modes cannot create an account or issue tokens.
- [x] Unit tests cover every new export and its failure paths.
- [x] Existing tests and immutable vectors are unchanged.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-64-registration-policy.md` passes.

## Out of scope

SMTP, verification endpoint, CAPTCHA verification, invite token administration and rate limiting. SSO (3c′), escrow endpoints (3c″), and subsequent ROADMAP phases.

## Open questions

_None._

## Log

### 2026-12-31 — Codex — Planner

Created from the v2 design, protocol registry and current Phase 3a/3b implementation.

### 2027-01-02 — Codex — Executor

Added start and finish policy checks using the shared `auth.registerStart` DTO. The supported slice denies disabled password/registration, token, email verification, hidden-address, CAPTCHA and attestation modes; it applies configured email patterns and rechecks terms at finish. Parsed-YAML test confirms a valid but unsupported CAPTCHA mode denies before downstream account/token work.

Readings: allowed email patterns are alternatives (any match); finish rechecks the saved canonical email and terms acceptance against current configuration. Test strength checks: temporarily inverted the token guard (supported-mode and token tests failed), changed `some` to `every` (alternate-pattern test failed), and inverted terms acceptance (required-terms test failed); restored all three.

The ticket's policy test, API typecheck, lint and format checks passed. Gate scope, typecheck, lint, format and ticket verification passed; `pnpm test` was blocked by 33 existing local-socket tests failing with `listen EPERM`, so the gate acceptance box remains unticked. The targeted suite passed (13 tests); immutable vectors and existing tests were not edited.
