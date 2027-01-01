---
id: P3-56
title: Persist the OPAQUE server setup safely
phase: 3
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-55, P3-22]
allowed_paths:
  - apps/api/src/auth/opaque-setup.ts
  - apps/api/test/auth/opaque-setup.test.ts
allow_protected: []
verify:
  - test -s apps/api/test/auth/opaque-setup.test.ts
  - pnpm -F @moneta/api exec vitest run test/auth/opaque-setup.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Persist the OPAQUE server setup safely. This is part of ROADMAP Phase 3c.

## Context

- `AGENTS.md` — INVARIANTS
- `ROADMAP.md` — Phase 3c
- `docs/configuration.md` § password
- `docs/identity-and-auth.md` § Email + password (OPAQUE)
- `apps/api/src/server-key/server-key.ts`

## Requirements

1. Create the OPAQUE setup at password.opaque_server_setup_path on first use, with restrictive permissions and atomic publication across concurrent starters; load the same setup after restart. Reuse the existing server-key file-publication pattern.
2. Validate existing setup via the crypto wrapper; malformed or unreadable setup fails closed and is never regenerated. Expose only a narrow service to run OPAQUE and derive stable server-secret auth identifiers, with redacted inspection and errors. Coordinate crypto validation/derivation with P3-55.

## Acceptance criteria

- [ ] Unit tests cover missing, existing, invalid and unreadable files and simultaneous initialization.
- [ ] Real OPAQUE registration before restart and login after reload succeeds with the same setup.
- [ ] Unit tests cover every new export and its failure paths.
- [ ] Existing tests and immutable vectors are unchanged.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-56-opaque-setup-store.md` passes.

## Out of scope

Boot wiring and endpoint implementation. SSO (3c′), escrow endpoints (3c″), and subsequent ROADMAP phases.

## Open questions

_None._

## Log

### 2026-12-31 — Codex — Planner

Created from the v2 design, protocol registry and current Phase 3a/3b implementation.
