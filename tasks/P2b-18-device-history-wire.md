---
id: P2b-18
title: Carry history certificates and revocations in rotation and directory
phase: 2b
status: in-progress
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-47]
allowed_paths:
  - docs/client-api.md
  - packages/schema/src/identity.ts
  - packages/schema/test/device-history.test.ts
  - packages/protocol/src/keys.ts
  - packages/protocol/test/device-history.test.ts
  - spec/client-api.v1.openapi.json
allow_protected: [docs/client-api.md]
verify:
  - test -s packages/schema/test/device-history.test.ts && test -s packages/protocol/test/device-history.test.ts
  - pnpm -F @moneta/schema test
  - pnpm -F @moneta/protocol test
  - pnpm -F @moneta/protocol --fail-if-no-match spec:check
max_diff_lines: 700
roadmap: []
claimed_by: codex
branch: task/P2b-18-device-history-wire
attempts: 0
---

## Goal

A client can publish the whole bundle of a compromised rotation in one request, and a reader receives the history certificates.

## Context

- `AGENTS.md` — INVARIANTS #5, #24, #27
- `docs/crypto-spec.md` § Device revocation (steps 1–2), § After a rotation, § JSON forms, § Signed objects
- `docs/client-api.md` § Keys
- `packages/crypto/src/device-history.ts`; Logs of `P1b-39` and `P1b-47`

## Requirements

1. Add the closed Zod schema of a signed `device_history`: `{ object: { cert, revocation }, signature }`, with the JSON forms of the
   two nested unsigned objects. Refuse an object whose parts name different users, servers or devices.
2. `Directory` gets an optional `histories` list. Absent means none, so existing answers and tests stay valid.
3. The body of `keys.publishRotation` gets optional `histories` and `revocations`. The server applies the whole body or nothing.
4. Document fields, atomicity and errors in client-api. Say that the server cannot judge what the user confirmed and that clients
   verify every entry. Regenerate the OpenAPI file with `spec:generate`.

## Acceptance criteria

- [ ] Parse tests: valid, unknown key, mismatched user, server and device, malformed signature, absent lists
- [ ] A bundle built by `rotateCompromised` round-trips through the schemas and still verifies
- [ ] Existing protocol and schema tests pass unchanged
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-18-device-history-wire.md` passes

## Out of scope

- Server handlers, `mergeDirectory` and any other use in sync-core.

## Open questions

_None._

## Log

### 2026-12-29 — Claude Opus 5.6 — Planner

Named by the P1b-39 and P1b-47 reviews: nothing carries `device_history` yet, and P5-57 must publish it.
