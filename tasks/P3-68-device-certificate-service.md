---
id: P3-68
title: Validate device enrollment and list certified devices
phase: 3
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-62, P3-51, P3-45, P2b-18, P5-99]
allowed_paths:
  - apps/api/src/auth/device-certificate.ts
  - apps/api/src/auth/device-service.ts
  - apps/api/test/auth/device-certificate.test.ts
allow_protected: []
verify:
  - test -s apps/api/test/auth/device-certificate.test.ts
  - pnpm -F @moneta/api exec vitest run test/auth/device-certificate.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
max_diff_lines: 450
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Validate device enrollment and list certified devices. This is part of ROADMAP Phase 3c.

## Context

- `AGENTS.md` — INVARIANTS
- `ROADMAP.md` — Phase 3c
- `docs/identity-and-auth.md` § Sessions without a device certificate, Devices
- `docs/crypto-spec.md` § Device certificate, Device ID
- `docs/client-api.md` § Devices
- `apps/api/src/storage/ports/{devices,keys}.ts`
- `packages/protocol/src/devices.ts`, `packages/crypto/src/identity.ts`

## Requirements

1. Validate the signed certificate using current published UMK, user/server and derived ID and the verified session proof key. Call Devices.register with current UMK, cap and family binding so promotion and idempotent repeat use existing atomic port semantics. Return cap result only after valid enrollment attempt.
2. Map stored signed device certificates into the shared Device DTO, preserving revoked/deactivated state and activity hints. Certified session only for list. Provide the enrollment validation for later keys.firstUpload without implementing that endpoint.

## Acceptance criteria

- [ ] Unit tests use genuine signed certificates and cover invalid signature, mismatched user/server/key/ID, no UMK, withdrawn key, repeat and cap.
- [ ] Integration seeds published keys via the existing atomic Keys.initialize port (3d owns firstUpload HTTP), then enrolls a second device and verifies in-place session promotion via P3-62.
- [ ] Unit tests cover every new export and its failure paths.
- [ ] Existing tests and immutable vectors are unchanged.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-68-device-certificate-service.md` passes.

## Out of scope

Key-directory HTTP, firstUpload HTTP, cap refusal consumption and revocation. SSO (3c′), escrow endpoints (3c″), and subsequent ROADMAP phases.

## Open questions

_None._

## Log

### 2026-12-31 — Codex — Planner

Created from the v2 design, protocol registry and current Phase 3a/3b implementation.
