---
id: P1b-06
title: HPKE (RFC 9180) seal/open for space keys
phase: 1b
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-03]
allowed_paths:
  - packages/crypto/src/v2/hpke.ts
  - packages/crypto/test/v2/hpke.test.ts
  - packages/crypto/test/v2/fixtures/rfc9180-a2-1.json
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/hpke.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/hpke.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 500
roadmap:
  - HPKE (RFC 9180) seal/open for epoch keys
claimed_by: claude
branch: task/P1b-06-hpke
attempts: 2
---

## Goal

Seal epoch and history keys to a user's UEK with standard HPKE base mode (D6).

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `docs/crypto-spec.md` § Primitives, § Keyring and epochs (`sealed_key`)
- RFC 9180 test vectors for DHKEM(X25519, HKDF-SHA256), HKDF-SHA256, ChaCha20-Poly1305
- P1b-01's decision on the HPKE implementation

## Requirements

1. `sealKey(recipientUekPub, info, key)` / `openKey(uekPriv, info, enc, ct)` per the spec's
   `info` encoding.
2. Implementation as decided in P1b-01; if composed from `@noble/*`, it must pass the RFC 9180
   vectors for this suite, checked in as a new test fixture.

## Acceptance criteria

- [x] RFC 9180 vectors for the suite pass
- [x] Opening with a different `info` (space, epoch, key class or recipient) fails
- [x] `scripts/ai/gate.sh tasks/P1b-06-hpke.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).

### 2026-12-15 — Claude — Executor

- `hpke.ts`: RFC 9180 base mode composed from `@noble/*` (Q7): `deriveKeyPair`, `keySchedule`,
  `sealBase` / `openBase` (single shot, sequence 0), `spaceKeyInfo`, `sealKey` / `openKey` (empty
  AAD, per crypto-spec § Keyring). Typed `HpkeError`; low-order keys rejected.
- Fixture `test/v2/fixtures/rfc9180-a2-1.json`, copied from the RFC text: key pair derivation, key
  schedule, seal and open of sequence 0 all match. Allowed path added for it.
- Gate attempt 1 failed on formatting of `tasks/P2b-03-*.md` on `develop` (fixed there).
- Merged into `develop` with the human's standing OK.
