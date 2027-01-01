---
id: P3-58
title: Back authentication exchange state with Redis
phase: 3
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-57, P3-20]
allowed_paths:
  - apps/api/package.json
  - pnpm-lock.yaml
  - apps/api/src/auth/redis-state.ts
  - apps/api/src/auth/redis-connection.ts
  - apps/api/vitest.config.ts
  - apps/api/vitest.auth.config.ts
  - apps/api/test/auth/redis-connection.test.ts
  - apps/api/test/auth/integration/redis-state.test.ts
allow_protected: []
verify:
  - test -s apps/api/test/auth/redis-connection.test.ts
  - test -s apps/api/test/auth/integration/redis-state.test.ts
  - pnpm -F @moneta/api exec vitest run --config vitest.auth.config.ts test/auth/integration/redis-state.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api exec vitest run test/auth/redis-connection.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api typecheck
max_diff_lines: 500
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Back authentication exchange state with Redis. This is part of ROADMAP Phase 3c.

## Context

- `AGENTS.md` — INVARIANTS
- `ROADMAP.md` — Phase 3c
- `docs/server.md` § Worker roles, Coordination
- `docs/configuration.md` § redis, sessions
- `apps/api/src/config/sections/redis.ts`

## Requirements

1. Research and reuse a maintained compatible Redis client following docs/reuse.md; record comparison in Log. Implement the P3-57 port with atomic operations and server-scoped TTLs. Support configured TCP, Unix socket and cluster/TLS/auth settings.
2. No fallback to process-local state for a production deployment; connection errors deny admission with sanitized errors. Close connections on shutdown. Add a dedicated opt-in Vitest auth integration configuration (test/auth/integration/**) and exclude this directory from the normal no-service test suite. Existing Postgres CI has no Redis service, so do not add the Redis-dependent cases to its suite.

## Acceptance criteria

- [ ] Run `docker compose up -d --wait redis` before the opt-in integration suite. Run the contract cases against real Redis using a unique namespace, including competing independent connections and TTL expiry; document the compose prerequisite in the test.
- [ ] Real OPAQUE one-use exchange state and nonce admission survive service-instance changes; Redis unavailability fails closed.
- [ ] Unit tests cover connection option mapping for all transport modes and failure/close handling; real Redis tests cover the adapter exports.
- [ ] Existing tests and immutable vectors are unchanged.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-58-auth-redis-state.md` passes.

## Out of scope

Nest boot integration. SSO (3c′), escrow endpoints (3c″), and subsequent ROADMAP phases.

## Open questions

_None._

## Log

### 2026-12-31 — Codex — Planner

Created from the v2 design, protocol registry and current Phase 3a/3b implementation.
