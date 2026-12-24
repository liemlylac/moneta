---
id: P3-33b
title: Sessions, device cap and accounts without a password in the Users and Devices ports
phase: 3
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-33]
allowed_paths:
  - apps/api/src/storage/ports/users.ts
  - apps/api/src/storage/ports/devices.ts
  - apps/api/src/storage/memory/users.ts
  - apps/api/src/storage/memory/devices.ts
  - apps/api/src/storage/memory/index.ts
  - apps/api/test/storage/conformance/users.ts
  - apps/api/test/storage/conformance/devices.ts
  - apps/api/test/storage/memory-users-devices.test.ts
allow_protected:
  - apps/api/test/storage/memory-users-devices.test.ts
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/storage/memory-users-devices.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 1100
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P3-33b-ports-sessions-device-cap
attempts: 2
---

## Goal

The ports hold everything Phase 3c needs for sessions and the device cap, before P3-36 turns them into columns.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #11, #12, #15, #22
- `docs/identity-and-auth.md` § Sessions without a device certificate, § At the device cap, § DPoP, § Devices
- `docs/client-api.md` § Auth, § Devices, § Directory and backup (revocation publish)
- `docs/server.md` § Storage ports; `docs/configuration.md` § `sessions` (`max_devices_per_user`)
- `apps/api/src/storage/ports/{users,devices}.ts` and the P3-33 Log

## Requirements

1. A token family stores the `jkt` it is bound to and has an optional `deviceId`. A family without one is
   provisional: it stores its end time and `rotate` answers `revoked` after it.
2. `rotate` takes the caller's `jkt`. Another `jkt` is refused as `not_found` and changes nothing: a stolen
   token without the key must not be able to end the session.
3. Registering a device from a provisional family turns that family into the device's in the same step.
4. Revoke one family (logout), and every family of a user except one or none (password change, reset).
5. `register` takes the cap and enforces it atomically over active devices: concurrent registrations never
   exceed it. The refusal is a typed result with the active devices. An identical repeat succeeds.
6. `deactivate(userId, deviceId, at)`: idempotent, frees the slot, blocks the key and ID for ever, revokes the
   device's families; the certificate stays. A deactivated device can still be revoked.
7. `revoke` also stores the signed revocation bytes in the same step, and lists return them.
8. `Users.create` accepts an account without an OPAQUE record (SSO); `setOpaqueRecord` can add the first one.
9. Every multi-part change publishes its state and its outbox entries together.

## Acceptance criteria

- [x] Each requirement has a conformance case that checks the stored state, refusals and failed appends included
- [x] Concurrent: two registrations for the last slot; `rotate` against logout; `deactivate` against `register`
- [x] The suites name no winner and no outbox order, and use no memory-adapter internals
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-33b-ports-sessions-device-cap.md` passes

## Out of scope

- Endpoints, JWTs, DPoP proof checks, refusal ids and flow state (3c, Redis); the key directory (P3-34)

## Open questions

_None._

## Log

### 2026-12-23 — Claude Opus 5.6 — Planner

From the P3-33 executor's report: these parts of identity-and-auth and client-api had no port. Requirement 2 is
an own reading: the spec binds the token to `jkt` and does not say what a mismatch does to the family.

### 2026-12-23 — Orchestrator (from the P3-33 review)

Tighten these conformance fixtures here, since this ticket edits the same suites. Mutants that survived P3-33:

- Public keys start with different bytes: use distinct P-256 keys that all start with `0x04`.
- Revocation race: assert that `revoke` succeeds, `rotate` gives `rotated` or `revoked`, the final status, and one outbox event.
- Hashes and OPAQUE records are uniform low bytes: use bytes above `0x7f` and vary every position. Check that `touch`
  changes only its own device and user.
- Family IDs: unique within a `userId` only (INVARIANT 22: the port is addressed by partition). The suite must not
  require different IDs across users, nor reuse one token hash for several families.
- `memory/users.ts` keeps a settled tail for ever: drop it when it is still the latest one.

### 2026-12-23 — claude-sonnet-5-6 — Executor (blocked on diff size)

All nine requirements, the adapter and both suites are written. Every other gate check passes; 47 mutations of
the adapter each fail the memory suite. Not retried: fitting 600 would mean dropping cases.
The P3-33 fixture notes are applied; the memory adapter now numbers families per user.

Conservative readings, all changeable:

- A provisional family is over from `endsAt` on (`at >= endsAt`); `rotate` and `register` take the time.
- Another `jkt` wins over every other answer: `not_found` also on a revoked or ended family.
- `register` with `from`: an unknown, revoked, ended or other device's family is `not_found` and nothing is stored.
  An identical repeat also promotes a provisional family. A repeat of a withdrawn device is `already_exists`.
- Different revocation bytes for a revoked device are a `conflict`.
- `deactivate` appends `device_deactivated` (requirement 9); on a revoked device it is a no-op; a deleted account
  still allows it. `isRevoked` stays false for a deactivated device.
- `revokeFamilies` with an unknown `except` revokes all. SSO accounts still need an `emailHash`.

For the Planner, before 3c (no port method or rule for these):

1. After `rotate` the caller cannot read the family's `deviceId` or whether it is provisional.
2. A second provisional family with the same key stays live after that device is revoked or deactivated.
3. `setOpaqueRecord` and `revokeFamilies` are two steps; a login with the old password can fall between them.

Reviewer: `register` in `memory/devices.ts` and the order of its checks.

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Small, process only: `max_diff_lines` 800, no code change. The diff is mostly conformance cases, and a split would
rewrite the `register` and `revoke` calls twice. Rejected: the split into P3-33c. Revisit if: never expected.

### 2026-12-23 — Codex gpt-6.3-astra — Reviewer: CHANGES REQUESTED (0845135)

Blockers: (1) a second provisional family with the key of a revoked or deactivated device still rotates, and new ones can
be created; (2) `register` promotes a family bound to another key (INVARIANT #12). Should-fix: (3) every fixture shares
one `jkt`, so conformance misses session isolation and revocation; (4) cap refusal and race tests miss state changes.

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Small, port shape only: the storage enforces the key binding inside the partition write.

- `NewDevice` and `Device` carry `jkt`, the RFC 7638 thumbprint of the certified key, computed by the caller. The port
  comment says so. Storage does not import `packages/crypto` for it. A `jkt` is unique per user, like the public key.
- `register` from a family whose `jkt` differs is `not_found`, checked before the duplicate and cap answers, and changes
  nothing. `createFamily` for a device needs that device's `jkt`.
- `revoke` and `deactivate` end every family with the device's `jkt`, provisional ones too, and `createFamily` refuses the
  `jkt` of a withdrawn device as `not_found`.
- The caller passes a validated cap; the protocol maximum is checked by the configuration (P3-45). Say so in the port.
- Conformance uses distinct P-256 keys with their real thumbprints. Cover findings 3 and 4 as the review lists them.

`max_diff_lines` 1000, all of it tests. Rejected: leaving the binding to 3c, where one forgotten check breaks INVARIANT #12.

### 2026-12-23 — claude-sonnet-5-6 — Executor (review fixes 1-5)

Done as the Planner decided; 25 mutations of the adapter fail the memory suite. Two gate runs failed on size only.
Readings: an identical repeat with another `jkt` is `already_exists`; a provisional family for an active
device's key is allowed; storage trusts the caller that `jkt` matches `publicKey`. Races run in both call orders.

### 2026-12-24 — Codex gpt-6.3-astra — Reviewer: CHANGES REQUESTED (32cec1f)

The earlier runtime blockers are fixed; no defect found in the adapter. Conformance gap: a refused registration could
bind a family to another device unnoticed. Edge cases: provisional rollback, repeat expiry, time moving backward in a test.

### 2026-12-24 — Claude Opus 5.6 — Executor (review fixes 1-4, tests only)

`touch` through the refused family, a retry under another device ID after a cap refusal, a provisional family in both
failed-append cases, the repeated family past its old end time, and a separate family for the expiry check.
`max_diff_lines` 1100 (planner, small): tests only.

### 2026-12-24 — Codex gpt-6.3-astra — Reviewer: APPROVE (a3ff2a3)

All four findings closed; their mutations now fail. 60 tests pass on the unchanged adapter. The orchestrator read the
diff, ran the full gate on a3ff2a3 and merged.
