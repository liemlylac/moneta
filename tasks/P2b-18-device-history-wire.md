---
id: P2b-18
title: Carry history certificates and revocations in rotation and directory
phase: 2b
status: review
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
max_diff_lines: 780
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

- [x] Parse tests: valid, unknown key, mismatched user, server and device, malformed signature, absent lists
- [x] A bundle built by `rotateCompromised` round-trips through the schemas and still verifies
- [x] Existing protocol and schema tests pass unchanged
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-18-device-history-wire.md` passes

## Out of scope

- Server handlers, `mergeDirectory` and any other use in sync-core.

## Open questions

_None._

## Log

### 2026-12-29 — Claude Opus 5.6 — Planner

Named by the P1b-39 and P1b-47 reviews: nothing carries `device_history` yet, and P5-57 must publish it.

### 2026-12-29 — Codex — Executor

Atomic lists per crypto-spec step 2, closed proofs and OpenAPI. Both signatures verified after
round-trip. Removing each identity check failed tests. Restored all. Full gate left to committer.

### 2026-12-29 — Claude Opus 5.6 — Review: CHANGES REQUESTED

Schemas, wire fields, OpenAPI and tests are right. Only the rotation paragraph of `docs/client-api.md` needs work:

1. **Blocking.** The new text dropped "the server atomically replaces the current public keys, backup blob and current certificates",
   so the document no longer says what a rotation replaces. Put that back.
2. **Blocking.** The old text had the client publish the compromised device's revocation first, to take it out of the active set. That
   sentence is gone and nothing replaces it. Write the rule of crypto-spec step 2: the revocations in the body take effect in the same
   transaction, a device named by one leaves the active set and is blocked, and `devices` must then match exactly the active devices
   that remain. A revocation published earlier through `keys.publishRevocation` stays valid and may be repeated here re-signed.
3. Say that a device never appears in both `devices` and `histories` of one body (`forbidden`).

No schema or code change.

### 2026-12-29 — Codex — Executor (fix round)

Restored the atomic replacement list and documented blocking and removal before matching the
remaining active set, earlier revocations and re-signing, and forbidden device/history overlap.
Docs only, so no mutation tests. Restored pinned dependencies after a stalled pnpm retry.
Scope failed before this log entry (723 lines vs 700, already over budget before the fix).
Kept tests and review history intact. Full gate pending scope resolution and socket access.
Schema and protocol suites (422 tests), Prettier and OpenAPI check via node --import tsx passed.

### 2026-12-29 — Claude Opus 5.6 — Review 2: APPROVE

The rotation paragraph again says what is replaced, when a revoked device leaves the active set, and which set `devices` must match.
Schemas, wire fields and tests were checked in round 1 and did not change. Duty for the server ticket of rotations: apply the body in
one transaction as written there.

`max_diff_lines` 700 -> 780: 584 of the lines are the generated OpenAPI file.
