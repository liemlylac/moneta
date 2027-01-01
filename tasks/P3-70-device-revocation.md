---
id: P3-70
title: Verify and persist signed device revocation
phase: 3
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-69, P3-62, P3-37b, P1b-47]
allowed_paths:
  - apps/api/src/auth/device-revocation.ts
  - apps/api/src/storage/ports/devices.ts
  - apps/api/src/storage/memory/devices.ts
  - apps/api/src/storage/postgres/devices.ts
  - apps/api/test/storage/postgres/device-revocation.test.ts
  - apps/api/test/auth/device-revocation.test.ts
allow_protected: []
verify:
  - test -s apps/api/test/auth/device-revocation.test.ts
  - pnpm -F @moneta/api exec vitest run test/auth/device-revocation.test.ts --passWithNoTests=false
  - test -s apps/api/test/storage/postgres/device-revocation.test.ts
  - pnpm -F @moneta/api exec vitest run --config vitest.pg.config.ts test/storage/postgres/device-revocation.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
max_diff_lines: 600
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Verify and persist signed device revocation. This is part of ROADMAP Phase 3c.

## Context

- `AGENTS.md` — INVARIANTS
- `ROADMAP.md` — Phase 3c
- `docs/crypto-spec.md` § Device revocation, After a rotation
- `docs/identity-and-auth.md` § Devices
- `docs/client-api.md` § Devices
- `packages/crypto/src/revocation.ts`, `apps/api/src/storage/ports/devices.ts`

## Requirements

1. Validate signed revocation DTO, target, user/server and applicable current UMK signature using crypto. Ensure storage cannot commit a stale verification after a concurrent key rotation; extend the port with a current-UMK compare-and-set under the user-partition lock, preserving existing callers. Verify live certified family under the same lock for the HTTP mutation.
2. Use existing Devices.revoke atomic write with exact signed bytes, idempotency, family revocation and outbox. Preserve historical certificates and signed revocation. Export a reusable service for the later keys role.

## Acceptance criteria

- [ ] Unit tests cover valid and invalid signatures, wrong scope, mismatched target, conflicting repeat and unknown device.
- [ ] Integration revokes a certified device through the service and verifies access and refresh denial while certificate and signed evidence remain stored.
- [ ] Unit tests cover every new export and its failure paths.
- [ ] Existing tests and immutable vectors are unchanged.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-70-device-revocation.md` passes.

## Out of scope

UMK rotation orchestration, directory endpoint and sockets. SSO (3c′), escrow endpoints (3c″), and subsequent ROADMAP phases.

## Open questions

_None._

## Log

### 2026-12-31 — Codex — Planner

Created from the v2 design, protocol registry and current Phase 3a/3b implementation.
