---
id: P3-71
title: Expose the four device endpoints on the generic role
phase: 3
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-67, P3-68, P3-69, P3-70]
allowed_paths:
  - apps/api/src/auth/devices.controller.ts
  - apps/api/src/auth/auth.module.ts
  - apps/api/src/auth/auth-http.ts
  - apps/api/src/errors/error-response.ts
  - apps/api/src/errors/error.filter.ts
  - apps/api/test/auth/devices-http.test.ts
allow_protected: []
verify:
  - test -s apps/api/test/auth/devices-http.test.ts
  - pnpm -F @moneta/api exec vitest run test/auth/devices-http.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Expose the four device endpoints on the generic role. This is part of ROADMAP Phase 3c.

## Context

- `AGENTS.md` — INVARIANTS
- `ROADMAP.md` — Phase 3c
- `docs/client-api.md` § Conventions, Devices
- `docs/identity-and-auth.md` § Sessions without a device certificate, At the device cap
- `packages/protocol/src/devices.ts`

## Requirements

1. Wire devices.list/register/deactivate/revoke with shared DTOs, verified session context, certified defaults, and explicit provisional exceptions. Validate path parameters and body, return the catalogue status and exact DeviceLimitError details only to eligible sessions.
2. Ensure signed-object responses and all errors are safe and scoped to the requesting user. Reuse P3-67 boundary machinery and role registration.

## Acceptance criteria

- [ ] Unit tests cover boundary validation and status mapping.
- [ ] Real HTTP integration covers certified list, provisional enrollment and promotion, cap refusal/deactivation, signed revocation, immediate access/refresh refusal, and cross-account denial. Published keys are seeded through storage as in P3-68.
- [ ] Unit tests cover every new export and its failure paths.
- [ ] Existing tests and immutable vectors are unchanged.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-71-devices-http.md` passes.

## Out of scope

Key directory and firstUpload HTTP (3d). SSO (3c′), escrow endpoints (3c″), and subsequent ROADMAP phases.

## Open questions

_None._

## Log

### 2026-12-31 — Codex — Planner

Created from the v2 design, protocol registry and current Phase 3a/3b implementation.
