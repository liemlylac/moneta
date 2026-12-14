---
id: P1b-04
title: DeviceKeyStore interface and in-memory software implementation
phase: 1b
status: todo
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-01, P1b-02]
allowed_paths:
  - packages/crypto/src/v2/device-keystore.ts
  - packages/crypto/src/v2/testing/memory-keystore.ts
  - packages/crypto/test/v2/device-keystore.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/device-keystore.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/device-keystore.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 300
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

The single interface every platform key store implements (D7), plus a software implementation
so all other v2 code and tests run without hardware.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `docs/crypto-spec.md` § Device key store
- `spikes/1a-hardware-keys/REPORT.md` if available

## Requirements

1. `DeviceKeyStore` exactly as in the spec (`generateSigningKey`, `sign`, `publicKey`, `wrap`,
   `unwrap`, `securityLevel`) and the `SecurityLevel` union.
2. `MemoryKeyStore`: P-256 ES256 via `@noble/curves`, AEAD wrap key; `securityLevel()` returns
   `software`. Lives under `testing/` and is documented as test-only.

## Acceptance criteria

- [ ] Signatures verify with the exported public key (ES256)
- [ ] `unwrap(wrap(x))` returns `x`; a tampered blob throws
- [ ] The private key is not reachable through any property of the instance
- [ ] `scripts/ai/gate.sh tasks/P1b-04-device-keystore.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).
