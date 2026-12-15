---
id: P1b-26
title: Separate OPAQUE identifiers for login and escrow
phase: 1b
status: done
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-13]
allowed_paths:
  - docs/crypto-spec.md
  - packages/crypto/src/v2/opaque.ts
  - packages/crypto/test/v2/opaque-purpose.test.ts
  - packages/crypto/test/v2/e2e/opaque-escrow.test.ts
allow_protected:
  - docs/crypto-spec.md
verify:
  - test -f packages/crypto/test/v2/opaque-purpose.test.ts
  - pnpm -F @moneta/crypto test
max_diff_lines: 250
roadmap: []
claimed_by: claude
branch: task/P1b-26-opaque-escrow-identity
attempts: 1
---

## Goal

The login and escrow-password OPAQUE registrations of one user use different credential
identifiers, so they get different per-user OPRF keys and neither record verifies as the other
(the human's decision of 2026-12-15, raised in P1b-13).

## Context

- `docs/crypto-spec.md` § Recovery-key escrow, § Encodings
- `packages/crypto/src/v2/opaque.ts` (P1b-13)

## Requirements

1. `OpaqueIdentity.purpose`: `login` (default) or `escrow`. Credential identifier and client
   identity: `user_id` for login, `escrow:<user_id>` for escrow (`user_id` never contains `:`).
   Server identity: `server_name` for both.
2. `serverRegistrationResponse` takes the purpose too.
3. Spec states the identifiers.

## Acceptance criteria

- [x] A login record never opens an escrow login and the reverse, even with the same password
- [x] Unit tests for the new parameter; e2e: register both, log in to each, keys differ
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-26-opaque-escrow-identity.md` passes

## Log

### 2026-12-15 — Claude — Executor

- `opaque.ts`: `OpaqueIdentity.purpose` (`login` default, `escrow`); credential identifier and client identity are `user_id` for login, `escrow:<user_id>` for escrow; server identity `server_name`. `serverRegistrationResponse` takes `purpose`. A `user_id` containing `:` is rejected.
- Login stays `user_id` so P1b-13's tests are unchanged; only escrow gets the prefix.
- `crypto-spec.md` § Escrow states the identifiers. Tests: `opaque-purpose.test.ts`, `e2e/opaque-escrow.test.ts`. Merged into `develop`.
