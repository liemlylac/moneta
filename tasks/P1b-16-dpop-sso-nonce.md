---
id: P1b-16
title: DPoP proofs (ES256 via DeviceKeyStore) and SSO nonce binding
phase: 1b
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-03, P1b-04]
allowed_paths:
  - packages/crypto/src/v2/dpop.ts
  - packages/crypto/src/v2/sso-nonce.ts
  - packages/crypto/test/v2/dpop.test.ts
  - packages/crypto/test/v2/sso-nonce.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/dpop.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/dpop.test.ts
  - test -f packages/crypto/test/v2/sso-nonce.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/sso-nonce.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 500
roadmap:
  - SSO nonce binding `SHA-256(server_name || jkt || random)` + ID-token checks (D2)
  - DPoP proof creation/verification (ES256 via `DeviceKeyStore`)
claimed_by:
branch:
attempts: 0
---

## Goal

Proofs that bind every request to the device key (D8) and SSO tokens to one server and key (D2).

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `docs/identity-and-auth.md` § DPoP, § SSO
- `docs/crypto-spec.md` § SSO nonce binding
- RFC 9449 (DPoP)

## Requirements

1. Create and verify DPoP proofs (`htm`, `htu`, `iat`, `jti`, `nonce`, `ath`), JWK thumbprint.
2. `ssoNonce(serverName, jkt, random32)` and its check.

## Acceptance criteria

- [ ] A proof for another method/URL/key fails
- [ ] A nonce computed for another `server_name` or `jkt` fails
- [ ] `scripts/ai/gate.sh tasks/P1b-16-dpop-sso-nonce.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`
- ID-token signature verification against provider keys (server, Phase 3c′)

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).
