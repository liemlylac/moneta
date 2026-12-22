---
id: P2b-11
title: Protocol DTOs for auth, SSO, devices and the keys role
phase: 2b
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P2b-05, P2b-07, P2b-10]
allowed_paths:
  - packages/protocol/src/auth.ts
  - packages/protocol/src/devices.ts
  - packages/protocol/src/keys.ts
  - packages/protocol/src/endpoints.ts
  - packages/protocol/src/index.ts
  - packages/protocol/test/auth.test.ts
  - packages/protocol/test/devices.test.ts
  - packages/protocol/test/keys.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/protocol exec vitest run test/auth.test.ts test/devices.test.ts test/keys.test.ts
  - pnpm -F @moneta/protocol test
  - pnpm -F @moneta/protocol typecheck
max_diff_lines: 520
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Every endpoint of `docs/client-api.md` § Auth, § SSO, § Devices and § Keys (key directory, backup
blob, to-device inbox, device-link relay, escrow) has its Zod request / response DTOs and an entry
in `ENDPOINTS`, so Phase 3c, 3c′, 3c″ and 3d implement them against one definition.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #11, #12, #15, #16, #19, #23, #24, #27; Code conventions
- `docs/client-api.md` § Conventions, § Auth, § SSO, § Devices, § Keys (P2b-05) — the source of
  every field; do not add, rename or drop one
- `docs/crypto-spec.md` § JSON forms, § Recovery-key escrow, § Device link, § SSO nonce binding
- `docs/sync-protocol.md` § Errors
- `packages/protocol/src/endpoint.ts`, `endpoints.ts`, `errors.ts`, `sync.ts` (P2b-10 patterns)
- `packages/schema/src/identity.ts` (P2b-07: signed objects, `BackupBlob`), `encoding.ts`,
  `username.ts`, `payload.ts` (`UserId`, `ServerName`)

## Requirements

1. `src/auth.ts` (§ Auth, § SSO), `src/devices.ts` (§ Devices), `src/keys.ts` (§ Keys): for each
   endpoint a `defineEndpoint` with `params` / `query` / `body` / `response` schemas, all
   `strict()`, byte fields with `base64urlBytes`, signed objects and `BackupBlob` reused from
   `@moneta/schema` (never redefined). OPAQUE messages are opaque base64url strings with the
   length bounds client-api.md gives.
2. Each endpoint's `role` and `auth` exactly as client-api.md states (`keys` role for the
   directory, inbox, link relay and escrow; `generic` for auth, SSO and devices).
3. Append the three modules' lists to `ENDPOINTS`; export through `src/index.ts`.
4. Tests are table-driven: per endpoint, one valid request and response, and failure cases for
   each field with a rule (missing, wrong type, wrong length, unknown key). The P2b-10 registry
   test covers role prefixes and id uniqueness.

## Acceptance criteria

- [ ] One `ENDPOINTS` entry per endpoint of the four client-api.md sections (a test lists the
      expected ids, copied from client-api.md)
- [ ] No DTO carries a password, a key secret or a recovery phrase in clear (test: no schema key
      matches `/password|secret|mnemonic|recovery_?key/i` except OPAQUE message fields named in
      client-api.md); INVARIANT #11
- [ ] Unit tests with failure paths for every DTO
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-11-protocol-auth-keys-dtos.md` passes

## Out of scope

- Handlers, OPAQUE logic, DPoP verification (Phase 3); users, contacts, spaces, media, pushers,
  realtime, discovery (P2b-12). If client-api.md is unclear on a field, set `blocked` with the
  question; do not decide it here.

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner

Created from ROADMAP Phase 2b. `risk: high` because these DTOs are the input validation of the
auth and escrow endpoints. If the four sections exceed `max_diff_lines`, block and ask the
Planner to split § Keys out.
