---
id: P3-33b
title: Sessions, device cap and accounts without a password in the Users and Devices ports
phase: 3
status: todo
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
max_diff_lines: 600
roadmap: []
claimed_by:
branch:
attempts: 0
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

- [ ] Each requirement has a conformance case that checks the stored state, refusals and failed appends included
- [ ] Concurrent: two registrations for the last slot; `rotate` against logout; `deactivate` against `register`
- [ ] The suites name no winner and no outbox order, and use no memory-adapter internals
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-33b-ports-sessions-device-cap.md` passes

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
