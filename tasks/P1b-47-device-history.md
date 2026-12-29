---
id: P1b-47
title: History-only device certificates after a UMK rotation
phase: 1b
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-39]
allowed_paths:
  - packages/crypto/src/device-history.ts
  - packages/crypto/src/records.ts
  - packages/crypto/src/revocation.ts
  - packages/crypto/src/index.ts
  - packages/crypto/test/device-history.test.ts
  - packages/crypto/test/vectors-history.json
allow_protected: []
verify:
  - test -s packages/crypto/test/device-history.test.ts
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json
  - pnpm -F @moneta/crypto test
max_diff_lines: 500
roadmap: []
claimed_by: codex
branch: task/P1b-47-device-history
attempts: 0
---

## Goal

A reader that knows only the new UMK can verify the history of a revoked device, and never more than that.

## Context

- `AGENTS.md` — INVARIANTS #2, #8, #12, #27
- `docs/crypto-spec.md` § After a rotation, § Signed objects, § Genesis
- `docs/client-verification.md` § Reading a rotated directory
- `tasks/P1b-39-umk-rotation-aftermath.md` Log

## Requirements

1. Add the `device_history` codec, label, signing and verification exactly as crypto-spec § After a rotation says. Both nested objects
   must name the same user, server and device.
2. Verify historical records, stubs and genesis with it, up to and including the embedded cutoff; take the minimum with a held
   revocation. Above it `revoked_device`; without a usable proof `bad_device_cert`.
3. Refuse it for DPoP, device activation, inbox messages and ephemeral events.
4. Issue it for each confirmed revoked device in a rotation, never an ordinary certificate beside it.
5. New vectors go into `vectors-history.json`; no existing vector changes.

## Acceptance criteria

- [ ] Positive and negative vectors: cutoff reached and passed, a missing space, a stripped or mismatched revocation, another user or
      server, a signature by the old UMK
- [ ] A held stricter revocation wins over the embedded one and the reverse
- [ ] A history certificate is refused in every live use
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-47-device-history.md` passes

## Out of scope

- The wire field of the directory answer (`docs/client-api.md`, `@moneta/protocol`) and its use in sync-core: a later ticket.

## Open questions

_None._

## Log

### 2026-12-29 — Claude Opus 5.6 — Planner

Follow-up named by P1b-39. P5-57 needs it to publish a compromised rotation.
