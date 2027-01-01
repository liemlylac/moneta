---
id: P3-69
title: Authorize one device deactivation after a valid cap refusal
phase: 3
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-68, P3-57, P3-62]
allowed_paths:
  - apps/api/src/auth/device-cap.ts
  - apps/api/src/storage/ports/devices.ts
  - apps/api/src/storage/memory/devices.ts
  - apps/api/src/storage/postgres/devices.ts
  - apps/api/test/storage/postgres/device-deactivation.test.ts
  - apps/api/src/auth/device-service.ts
  - apps/api/test/auth/device-cap.test.ts
allow_protected: []
verify:
  - test -s apps/api/test/auth/device-cap.test.ts
  - pnpm -F @moneta/api exec vitest run test/auth/device-cap.test.ts --passWithNoTests=false
  - test -s apps/api/test/storage/postgres/device-deactivation.test.ts
  - pnpm -F @moneta/api exec vitest run --config vitest.pg.config.ts test/storage/postgres/device-deactivation.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
max_diff_lines: 600
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Authorize one device deactivation after a valid cap refusal. This is part of ROADMAP Phase 3c.

## Context

- `AGENTS.md` — INVARIANTS
- `ROADMAP.md` — Phase 3c
- `docs/identity-and-auth.md` § At the device cap
- `docs/client-api.md` § Devices
- `apps/api/src/storage/ports/devices.ts`, `packages/protocol/src/devices.ts`

## Requirements

1. Convert admissible cap result to DeviceLimitError with active devices and a server-issued expiring refusal identifier, bound to the provisional family, proof key and attempted certificate.
2. Consume authorization at most once and allow only an eligible listed device of that user. Use authoritative storage to ensure eligible state and deactivation consistency; extend the existing port with a conditional deactivation that checks the live provisional family, bound key and active target under the user-partition lock. Preserve existing callers and ensure the outbox entry and withdrawal remain atomic. Keep certificate for historical verification.

## Acceptance criteria

- [ ] Unit tests cover refusal shape, expiry, family and proof binding, eligible target, and concurrent consume.
- [ ] Integration fills the configured cap, deactivates one eligible device using the refusal, confirms immediate session denial and retries enrollment successfully.
- [ ] Unit tests cover every new export and its failure paths.
- [ ] Existing tests and immutable vectors are unchanged.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-69-device-cap-refusal.md` passes.

## Out of scope

Signed revocation, directory and realtime sockets. SSO (3c′), escrow endpoints (3c″), and subsequent ROADMAP phases.

## Open questions

_None._

## Log

### 2026-12-31 — Codex — Planner

Created from the v2 design, protocol registry and current Phase 3a/3b implementation.
