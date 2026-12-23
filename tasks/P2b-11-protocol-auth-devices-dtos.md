---
id: P2b-11
title: Protocol DTOs for auth, SSO and devices
phase: 2b
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P2b-05b, P2b-07, P2b-10]
allowed_paths:
  - packages/protocol/src/auth.ts
  - packages/protocol/src/devices.ts
  - packages/protocol/src/endpoints.ts
  - packages/protocol/src/index.ts
  - packages/protocol/test/auth.test.ts
  - packages/protocol/test/devices.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/protocol --fail-if-no-match exec vitest run test/auth.test.ts test/devices.test.ts --passWithNoTests=false
  - pnpm -F @moneta/protocol --fail-if-no-match test
  - pnpm -F @moneta/protocol --fail-if-no-match typecheck
max_diff_lines: 580
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P2b-11-protocol-auth-devices-dtos
attempts: 0
---

## Goal

Every endpoint of `docs/client-api.md` § Auth, § SSO and § Devices has its Zod request /
response DTOs and an entry in `ENDPOINTS`, so Phase 3c and 3c′ implement them against one
definition.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #11, #12, #15, #19, #23, #24, #27; Code conventions
- `docs/client-api.md` § Conventions, § Auth, § SSO, § Devices (P2b-05b) — the source of every
  field; do not add, rename or drop one
- `docs/identity-and-auth.md` § Login, § Sessions without a device certificate (P2b-05a)
- `docs/crypto-spec.md` § JSON forms, § SSO nonce binding
- `docs/sync-protocol.md` § Errors, § Response bodies
- `packages/protocol/src/endpoint.ts`, `endpoints.ts`, `errors.ts`, `sync.ts` (P2b-10 patterns)
- `packages/schema/src/identity.ts` (P2b-07: `DeviceCert` and its signed wrapper),
  `encoding.ts`, `payload.ts` (`UserId`, `ServerName`)

## Requirements

1. `src/auth.ts` (§ Auth, § SSO) and `src/devices.ts` (§ Devices): for each endpoint a
   `defineEndpoint` with `params` / `query` / `body` / `response` schemas, request bodies
   `strict()`, response bodies as sync-protocol § Response bodies says, byte fields with
   `base64urlBytes`, signed device certificates reused from `@moneta/schema` (never redefined).
   OPAQUE messages are opaque base64url strings with the length bounds client-api.md gives.
2. Each endpoint's `role` and `auth` exactly as client-api.md states.
3. Append both modules' lists to `ENDPOINTS`; export through `src/index.ts`.
4. Tests are table-driven: per endpoint, one valid request and response, and failure cases for
   each field with a rule (missing, wrong type, wrong length, unknown key in a request). The
   P2b-10 registry test covers role prefixes and id uniqueness.

## Acceptance criteria

- [x] One `ENDPOINTS` entry per endpoint of the three client-api.md sections (a test lists the
      expected ids, copied from client-api.md)
- [x] No DTO carries a password, a key secret or a recovery phrase in clear (test: no schema key
      matches `/password|secret|mnemonic|recovery_?key/i` except OPAQUE message fields named in
      client-api.md); INVARIANT #11
- [x] Unit tests with failure paths for every DTO
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-11-protocol-auth-devices-dtos.md` passes

## Out of scope

- Handlers, OPAQUE logic, DPoP verification (Phase 3); the keys role (P2b-12). If client-api.md
  is unclear on a field, set `blocked` with the question; do not decide it here.

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner

Created from ROADMAP Phase 2b. `risk: high` because these DTOs are the input validation of the
auth endpoints. Review round 1 (F12): § Keys split out into P2b-12.

### 2026-12-23 — Claude Sonnet 5.6 — Executor

`auth.ts`, `devices.ts`, registry, exports and tests written; typecheck, lint, format, tests and
`verify` pass, and line mutations are caught. Blocked on the diff size alone (see Open questions).
The ticket is tier A; run on Sonnet as dispatched.

Readings, all changeable:

- Registry `auth` is `dpop` for proof-only, session and provisional calls; `Endpoint` cannot tell
  them apart, so Phase 3 handlers must enforce the difference.
- `email`: nonempty and already canonical (NFKC, trimmed, lowercased); no format or length rule.
- JWT: three nonempty base64url parts. `redirect_uri`: absolute, no fragment (RFC 3986).
- 302 endpoints have `response: z.undefined()`. `sso.callbackForm` is a `body`; the registry does
  not record its form encoding.
- `DeviceLimitError` is exported because `ErrorBody` strips `details`; its devices must be
  `active`, with no length bound.
- `devices.revoke` does not compare the path id with `revocation.object.deviceId`: the handler does.

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Small, process only. The diff size question → A: `max_diff_lines` 580. The excess is tests, and a split would
leave the password-field test without the device endpoints. Revisit if: the reviewer finds the diff too large.

### 2026-12-23 — Codex — Reviewer: APPROVE (1a9ebe6)

All 22 endpoints match the catalogue; gate passes. Edge cases EC-262 and EC-263. Phase 3 must enforce the
closed provisional scope itself: the registry says only `dpop`.
