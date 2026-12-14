---
id: P1b-05
title: UMK/UEK generation, device certificates, cross-signing, handle claims
phase: 1b
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-03, P1b-04]
allowed_paths:
  - packages/crypto/src/v2/identity.ts
  - packages/crypto/test/v2/identity.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/identity.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/identity.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 500
roadmap:
  - Generate UMK/UEK, device certificates, cross-signing of another user's UMK
  - Handle claim signing/verification; contact pinning rules (D14)
claimed_by:
branch:
attempts: 0
---

## Goal

User identity keys and every UMK signature: device certs, other users' UMKs, handle claims.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `docs/crypto-spec.md` § Key hierarchy, § Device certificate, § Cross-signing other users,
  § Handle claims and pinning
- `docs/identity-and-auth.md` § Identity

## Requirements

1. Generate UMK (Ed25519) and UEK (X25519).
2. Sign/verify `device_cert`, cross-signature and `handle_claim` with the domain-separated
   prefixes and `lp()` encodings from the spec.
3. Verification returns a typed result naming the failing check.

## Acceptance criteria

- [ ] A cert signed by another UMK fails verification
- [ ] Changing any field of a cert, cross-signature or handle claim fails verification
- [ ] A signature for one purpose never verifies as another (domain separation test)
- [ ] `scripts/ai/gate.sh tasks/P1b-05-identity-keys.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).
