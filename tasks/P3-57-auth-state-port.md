---
id: P3-57
title: Define bounded shared authentication exchange state
phase: 3
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-55, P3-20, P3-25]
allowed_paths:
  - apps/api/src/auth/state.ts
  - apps/api/src/auth/memory-state.ts
  - apps/api/test/auth/state.test.ts
allow_protected: []
verify:
  - test -s apps/api/test/auth/state.test.ts
  - pnpm -F @moneta/api exec vitest run test/auth/state.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
max_diff_lines: 400
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Define bounded shared authentication exchange state. This is part of ROADMAP Phase 3c.

## Context

- `AGENTS.md` — INVARIANTS
- `ROADMAP.md` — Phase 3c
- `docs/client-api.md` § Conventions, Auth, Devices
- `docs/server.md` § Worker roles, Coordination
- `docs/configuration.md` § sessions, redis

## Requirements

1. Define a typed expiring auth-state port for server-issued nonces, atomic JTI admission, one-use purpose/key-bound OPAQUE exchange state, and cap-refusal state. State carries only the minimum required internal fields and validates stored data.
2. Provide an injectable memory implementation for tests; enforce expiry, atomic conditional consumption, and isolation by server and purpose. Specify bounded lifetimes and cleanup consistent with config and the provisional session deadline; do not accept client-supplied identifiers as authority.

## Acceptance criteria

- [ ] Unit tests exercise expiry boundaries, mismatched binding, simultaneous consumption and admission, and isolated namespaces.
- [ ] Integration test drives a real OPAQUE exchange through the state port using independent service instances sharing one test store.
- [ ] Unit tests cover every new export and its failure paths.
- [ ] Existing tests and immutable vectors are unchanged.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-57-auth-state-port.md` passes.

## Out of scope

Production Redis adapter, API controllers. SSO (3c′), escrow endpoints (3c″), and subsequent ROADMAP phases.

## Open questions

_None._

## Log

### 2026-12-31 — Codex — Planner

Created from the v2 design, protocol registry and current Phase 3a/3b implementation.
