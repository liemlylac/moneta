---
id: P3-67
title: Wire auth endpoints into the generic role
phase: 3
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-58, P3-61, P3-62, P3-65, P3-66, P3-49]
allowed_paths:
  - apps/api/src/auth/auth.module.ts
  - apps/api/src/auth/auth.controller.ts
  - apps/api/src/auth/auth-http.ts
  - apps/api/src/modules/generic/generic.module.ts
  - apps/api/src/errors/error-response.ts
  - apps/api/src/errors/error.filter.ts
  - apps/api/src/boot.ts
  - apps/api/test/auth/auth-http.test.ts
allow_protected: []
verify:
  - test -s apps/api/test/auth/auth-http.test.ts
  - pnpm -F @moneta/api exec vitest run test/auth/auth-http.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
max_diff_lines: 600
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Wire auth endpoints into the generic role. This is part of ROADMAP Phase 3c.

## Context

- `AGENTS.md` — INVARIANTS
- `ROADMAP.md` — Phase 3c
- `docs/client-api.md` § Conventions, Auth
- `docs/server.md` § Worker roles, Coordination
- `apps/api/src/app.ts`, `boot.ts`, `roles/role-route.ts`, `errors/error.filter.ts`
- `packages/protocol/src/auth.ts`

## Requirements

1. Wire the six slice endpoints registerStart/Finish, loginStart/Finish, refresh and logout through the generic role, shared strict request/response schemas, proof/session verification and services. Use the registry paths and role metadata.
2. Connect production auth state and OPAQUE setup lifecycle through boot; avoid adding mandatory services to existing bare app fixtures and close resources on failures and shutdown. Allow an explicit test module with memory state.
3. Map typed auth failures to safe catalogue envelopes including use_dpop_nonce with DPoP-Nonce; existing generic error scrubbing remains effective. No auth body or header enters telemetry.

## Acceptance criteria

- [ ] Unit tests exercise the boundary mapper and DTO failure paths.
- [ ] Real Nest/Fastify injection end-to-end runs registration, login, refresh and logout with client-generated proofs and actual OPAQUE. Checks challenge headers, CORS, malformed request, role separation, and provisional scope.
- [ ] Unit tests cover every new export and its failure paths.
- [ ] Existing tests and immutable vectors are unchanged.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-67-auth-http.md` passes.

## Out of scope

Password reset/change, email verification, device controllers. SSO (3c′), escrow endpoints (3c″), and subsequent ROADMAP phases.

## Open questions

_None._

## Log

### 2026-12-31 — Codex — Planner

Created from the v2 design, protocol registry and current Phase 3a/3b implementation.
