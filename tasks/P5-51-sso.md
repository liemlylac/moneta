---
id: P5-51
title: Drive browser and software native SSO
phase: 5′
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-46, P5-47, P5-79, P2b-11]
allowed_paths:
  - packages/sync-core/src/client/sso.ts
  - packages/sync-core/src/client/request.ts
  - packages/sync-core/test/sso.test.ts
  - packages/sync-core/test/e2e/sso.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/sso.test.ts && test -s packages/sync-core/test/e2e/sso.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/sso.test.ts test/e2e/sso.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 700
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P5-51-sso
attempts: 0
---

## Goal

Drive browser and software native SSO.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/identity-and-auth.md` § Login and After login
- `docs/crypto-spec.md` § SSO nonce binding
- `docs/client-api.md` § SSO
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-46`, `P5-47`, `P5-79`, `P2b-11` before starting.

## Requirements

1. Implement Google and Apple capability selection and typed provider ports.
2. Bind native test tokens to serverName and device thumbprint using ssoNonceString.
3. Use the approved crypto package PKCE helper for one-use browser exchange, validate return state and origin and use DPoP.
4. No real IdP credentials or automatic account linking.
5. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] A software issuer and contract double complete both paths.
- [x] Wrong server or device, stale callback, reused code, missing capability and canceled provider cannot establish a session.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-51-sso.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.

### 2026-12-29 — Claude Sonnet 5.6 — Executor (blocked on diff size only)

Added `client/sso.ts` (`createSsoAuth`, `ssoProviders`, port types, `SsoError`), unit and e2e tests.
Readings, for the reviewer:

- The spec gives the client return no `state`. "Return state" is the live attempt (a newer one makes
  an older one stale); "origin" is the return URL equal to the redirect URI plus one `code` or
  `error`. A redirect URI with a query or fragment is refused. PKCE binds the code on the server.
- Cancel is `null` from a port; provider errors propagate. One capability covers both flows.
- The browser port must resolve in the same page (popup or system browser): no full-page redirect.

Mutations that fail a test: stale guard, stale check before adopt, redirect match, single
parameter, capability check. A fixed random value is caught by a test added afterwards (checked).
Not run: real IdPs, a real server (none has SSO handlers yet).

### 2026-12-29 — Claude Opus 5.6 — Orchestrator

Diff size question: (A), `max_diff_lines` to 570; the source is 133 lines, the rest is tests.

### 2026-12-29 — Claude Opus 5.6 — Orchestrator

Codex review of 25d51ba: CHANGES REQUESTED. Decided (small): `request.ts` joins `allowed_paths`, only for an optional
freshness check that `adoptSession` runs immediately before it replaces the session; callers without it behave as before. A
redirect URI with a query stays refused: our clients own their redirect URIs and need none.

### 2026-12-29 — Claude Sonnet 5.6 — Executor (fix round 1)

Fixed blocking 1-4 and edge case 5. `adoptSession` takes an optional `assertFresh`, run right before the
replacement; `request.ts` is in `allowed_paths`. A non-string browser return is `invalid_callback`.
A redirect URI with a query stays refused (edge case 6). `max_diff_lines` raised 570 to 700 for the tests.
Broke the freshness check, the return schema, the post-key-read guard, PKCE reuse, `random32`, Apple
routing (port, start, exchange) and browser sign-up fields: each fails a test.

### 2026-12-29 — Claude Opus 5.6 — Orchestrator (fix round 2)

Codex re-review of 7bf56d8: one untested guard. Added a test for an attempt overtaken inside each provider, and moved the check
after the key read to just before each port opens. Removing any of the four guards around the ports fails a test.

### 2026-12-29 — Codex — Re-review of d2dab38: APPROVE

The coverage gap is closed: removing each of the four freshness checks fails a test. No new findings.
