---
id: P3-72
title: Verify the complete Phase 3c authentication flow
phase: 3
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-67, P3-71]
allowed_paths:
  - apps/api/test/auth/phase-3c-scenario.ts
  - apps/api/test/auth/phase-3c.e2e.test.ts
  - apps/api/test/auth/integration/phase-3c.e2e.test.ts
allow_protected: []
verify:
  - test -s apps/api/test/auth/phase-3c.e2e.test.ts
  - test -s apps/api/test/auth/integration/phase-3c.e2e.test.ts
  - pnpm -F @moneta/api exec vitest run test/auth/phase-3c.e2e.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api exec vitest run --config vitest.auth.config.ts test/auth/integration/phase-3c.e2e.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
max_diff_lines: 650
roadmap:
  - 3c Email + OPAQUE register/login, devices, DPoP-bound access/refresh tokens, nonce + replay
claimed_by:
branch:
attempts: 0
---

## Goal

Verify the complete Phase 3c authentication flow. This is part of ROADMAP Phase 3c.

## Context

- `AGENTS.md` — INVARIANTS
- `ROADMAP.md` — Phase 3c
- `docs/client-api.md` § Conventions, Auth, Devices
- `docs/identity-and-auth.md` § Login, Sessions without a device certificate, DPoP, Devices
- `apps/api/test/storage/postgres/test-config.ts`

## Requirements

1. Add new shared-scenario tests exercising the real HTTP application with memory storage and Postgres/Redis, using actual client OPAQUE and DPoP helpers. Use `docker compose up -d --wait postgres redis` for the opt-in integration suite. Use disposable test databases and isolated state, close all resources.
2. Use the verification-off slice configuration. Register, log in from a fresh proof key, verify provisional restrictions; seed first published keys using the already implemented atomic storage port because firstUpload HTTP is Phase 3d. Enroll another device, verify in-place promotion, list, refresh, log out, and revoke. Check stored family state and evidence and protocol response shapes.
3. Exercise duplicate registration, nonce challenge/retry, rejected repeated proof, login privacy, wrong-key token denial, cap deactivation, failure after expiry and cross-instance authoritative checks. Tick exactly the ROADMAP 3c checkbox only after all dependencies and this scenario pass.

## Acceptance criteria

- [ ] Unit assertions/helpers cover any exported test utilities and failure paths.
- [ ] The same end-to-end scenario passes against both storage configurations and real Redis for the Postgres run.
- [ ] All Phase 3c routes have explicit success and failure assertions; no later-phase HTTP endpoints are required.
- [ ] Unit tests cover every new export and its failure paths.
- [ ] Existing tests and immutable vectors are unchanged.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-72-phase-3c-e2e.md` passes.

## Out of scope

Password reset/change, SMTP verification, SSO (3c′), escrow endpoints (3c″), key directory and subsequent ROADMAP phases.

## Open questions

_None._

## Log

### 2026-12-31 — Codex — Planner

Created from the v2 design, protocol registry and current Phase 3a/3b implementation.
