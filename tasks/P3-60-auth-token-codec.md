---
id: P3-60
title: Issue and verify server-bound access and refresh token representations
phase: 3
status: todo
size: L
risk: high
tier: A
human_review: required
depends_on: [P3-55, P3-22, P3-59]
allowed_paths:
  - apps/api/src/auth/token-codec.ts
  - packages/crypto/src/access-token.ts
  - packages/crypto/src/server-key.ts
  - packages/crypto/src/index.ts
  - packages/crypto/package.json
  - packages/crypto/test/access-token.test.ts
  - pnpm-lock.yaml
  - apps/api/test/auth/token-codec.test.ts
allow_protected: []
verify:
  - test -s apps/api/test/auth/token-codec.test.ts
  - pnpm -F @moneta/api exec vitest run test/auth/token-codec.test.ts --passWithNoTests=false
  - test -s packages/crypto/test/access-token.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/access-token.test.ts --passWithNoTests=false
  - pnpm -F @moneta/crypto typecheck
  - pnpm -F @moneta/api typecheck
max_diff_lines: 550
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

Issue and verify server-bound access and refresh token representations. This is part of ROADMAP Phase 3c.

## Context

- `AGENTS.md` — INVARIANTS
- `ROADMAP.md` — Phase 3c
- `docs/identity-and-auth.md` § DPoP
- `docs/client-api.md` § Conventions, Auth
- `docs/configuration.md` § sessions, server
- `apps/api/src/server-key/server-key.ts`

## Requirements

1. Use existing server-key signing and crypto verification through packages/crypto. Define a validated internal JWT claims representation for issuer/server, subject, family, expiry and cnf.jkt; enforce issuer, signature, fixed algorithm and time bounds. Use jose 6 as selected in docs/reuse.md, inside packages/crypto only; check compatibility with the server signing store and existing key representation. All JWT signature operations remain inside crypto. Keep the server store signing interface and public-key verification; do not export its private seed. Honor configured key retirement expiry where applicable.
2. Provide opaque refresh token issuance and parsing that locates the user partition and family without lookup scans, contains independent secure random material and stores only its digest. Keep all signing/hashing through crypto. No token or claims payload in logging.

## Acceptance criteria

- [ ] Unit tests cover round trip, malformed claims/token, expiry and key/server mismatch.
- [ ] Integration exercises the actual server key store with a freshly generated token, persisted family and real crypto verification.
- [ ] Unit tests cover every new export and its failure paths.
- [ ] Existing tests and immutable vectors are unchanged.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-60-auth-token-codec.md` passes.

## Out of scope

Session issuance and request guards. SSO (3c′), escrow endpoints (3c″), and subsequent ROADMAP phases.

## Open questions

_None._

## Log

### 2026-12-31 — Codex — Planner

Created from the v2 design, protocol registry and current Phase 3a/3b implementation.
