---
id: P3-55
title: Provide server authentication randomness and identifiers
phase: 3
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-54, P3-36]
allowed_paths:
  - packages/crypto/src/server-auth.ts
  - packages/crypto/package.json
  - pnpm-lock.yaml
  - packages/crypto/src/index.ts
  - packages/crypto/test/server-auth-identifiers.test.ts
allow_protected: []
verify:
  - test -s packages/crypto/test/server-auth-identifiers.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/server-auth-identifiers.test.ts --passWithNoTests=false
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 350
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Provide server authentication randomness and identifiers. This is part of ROADMAP Phase 3c.

## Context

- `AGENTS.md` — INVARIANTS
- `ROADMAP.md` — Phase 3c
- `docs/identity-and-auth.md` § Identity, Email + password (OPAQUE)
- `docs/client-api.md` § Auth
- `apps/api/src/storage/keys.ts`, `packages/crypto/src/auth-randomness.ts`

## Requirements

1. Expose cryptographically secure random opaque tokens (at least 32 bytes) and random 128-bit user IDs with the canonical lowercase base32 representation accepted by storage. Reuse existing encoding and randomness facilities.
2. Provide the server-facing digest and keyed derivation operations necessary for private email lookup, stable fake OPAQUE credential identifiers and refresh-token hashes; keep all primitive calls inside crypto. Use distinct purposes for keyed derivations, and reuse canonicalEmail. Derivation must use the same durable server secret across instances and restarts; expose a narrow function accepting the persisted OPAQUE setup without exposing its contents. Use a maintained encoding library where appropriate.

## Acceptance criteria

- [ ] Unit tests check canonical encodings, input validation, deterministic derivation, domain separation, and distinct generated identifiers.
- [ ] Integration test uses a generated user ID and the fake credential identifier in the existing OPAQUE wrappers; no new vector changes.
- [ ] Unit tests cover every new export and its failure paths.
- [ ] Existing tests and immutable vectors are unchanged.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-55-auth-random-identifiers.md` passes.

## Out of scope

Storage, JWT serialization and OPAQUE setup persistence. SSO (3c′), escrow endpoints (3c″), and subsequent ROADMAP phases.

## Open questions

_None._

## Log

### 2026-12-31 — Codex — Planner

Created from the v2 design, protocol registry and current Phase 3a/3b implementation.
