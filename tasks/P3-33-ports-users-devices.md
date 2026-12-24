---
id: P3-33
title: Users and Devices ports: accounts, devices, refresh-token families, revocation (memory + conformance)
phase: 3
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-31, P3-35b, P2b-05b, P2b-11]
allowed_paths:
  - apps/api/src/storage/ports/users.ts
  - apps/api/src/storage/ports/devices.ts
  - apps/api/src/storage/storage.ts
  - apps/api/src/storage/memory/users.ts
  - apps/api/src/storage/memory/devices.ts
  - apps/api/src/storage/memory/index.ts
  - apps/api/test/storage/conformance/users.ts
  - apps/api/test/storage/conformance/devices.ts
  - apps/api/test/storage/memory-users-devices.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/storage/memory-users-devices.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/storage/memory.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 900
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P3-33-ports-users-devices
attempts: 0
---

## Goal

The `Users`/`Devices` port of D23 (partition `user_id`), including the refresh-token family
compare-and-set and device revocation, with the memory adapter and a conformance suite that
catches the refresh-token reuse race.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #1, #11, #12, #15, #22
- `docs/server.md` § Storage ports (rules, ports table, conformance concurrency list), § Scaling (`devices (user_id, device_id)`, `refresh_tokens`, `device_certs` keyed by `user_id`)
- `docs/identity-and-auth.md` § Login, § DPoP (the refresh-token rules: bound to `jkt`, rotated on every use, reuse detection), § Devices (and the endpoint catalogue in `docs/client-api.md` § Auth, § Devices, from P2b-05b)
- `docs/crypto-spec.md` § Device certificate, § Device revocation, § Password (OPAQUE record is an opaque blob to the server)
- `packages/protocol/src/auth.ts`, `devices.ts` (P2b-11) — wire shapes; the port stores bytes and ids, not DTOs
- `apps/api/src/storage/*` (P3-31) — errors, branded keys, harness

## Requirements

1. `Users` port: `create({ userId, emailHash, opaqueRecord })` (fails `already_exists`; the
   e-mail address itself, which 3c needs to send mail, is not stored yet: it is an additive port
   method the 3c ticket adds, see `tasks/EDGE-CASES.md`),
   `get(userId)`, `setOpaqueRecord(userId, expectedVersion, record)` (CAS on a version counter),
   `markDeleted`. The server never stores a password or anything derived from it (INVARIANT #11).
2. `Devices` port (same partition): `register(userId, device)` with the device's public key and
   certificate bytes, `list`, `get`, `revoke(userId, deviceId, at)` idempotent, `isRevoked`.
3. Refresh-token families (same partition): `createFamily(userId, deviceId, tokenHash)`,
   `rotate(userId, familyId, presentedHash, newHash)` returning `rotated | reuse_detected |
revoked`; every call carries the `userId` it is partitioned by, so an adapter can address the
   partition without a scan. On `reuse_detected` the whole family is revoked atomically. `touch`
   records last use.
4. Every call takes the `UserId` it is partitioned by; no method scans users. Lookup by e-mail goes
   through `Lookups` (P3-31) first.
5. Revoking a device also marks its families revoked in the same partition operation and appends an
   outbox entry for index cleanup (uses the `OutboxWriter` of P3-31).
6. `Storage` gains `users` and `devices`; memory adapter implements them with the same atomicity.

## Acceptance criteria

- [x] Conformance: two concurrent `rotate` calls with the same presented token — exactly one `rotated`, the other `reuse_detected`, and afterwards the family is `revoked` for both tokens
- [x] `rotate` with a stale token after a successful rotate → `reuse_detected` + family revoked
- [x] `rotate` called with a `userId` that does not own the family fails `not_found`, never rotates
- [x] Concurrent `create` of one `userId`: one wins; `setOpaqueRecord` with a stale version fails `conflict`
- [x] Revoked device: `isRevoked` true, `register` of the same `deviceId` fails, families revoked, outbox entry appended exactly once even when `revoke` is called twice
- [x] No port method accepts or returns plaintext password material (type-level: only `Uint8Array` opaque records)
- [x] Every function, class and schema this ticket exports has a unit test, failure paths included
- [x] `scripts/ai/gate.sh tasks/P3-33-ports-users-devices.md` passes

## Out of scope

- Auth endpoints (3c), DPoP nonce and `jti` caches (Redis), escrow and key directory (P3-34)

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3b. Waits for the auth catalogue (P2b-05b) and DTOs (P2b-11) so the
stored fields match the wire. If P2b-11 changes a field this port stores, the executor blocks and
asks the Planner, never guesses.

### 2026-12-22 — Claude — Planner (review round 1)

`rotate` takes the `userId`; fixed the identity-and-auth citation (refresh tokens are in § DPoP); the e-mail address is deliberately left to an additive 3c port method.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 8: after P3-35b (`storage.ts`, `memory/index.ts`). Records go first because this ticket waits for P2b-05b.

### 2026-12-23 — claude-sonnet-5-6 — Executor

Added both ports, the memory adapter and the two conformance suites. User-partition writes are serialised; a revocation stages its outbox entry before changing state. Conformance takes an `onAppend` hook, as the spaces suite takes `onStep`; adapters need only `StorageHandle`. Mutation run: every behavioural mutant failed a test (one equivalent mutant in the lock tail survived).
Conservative readings, all changeable: any non-current hash is reuse; `newHash` equal to the current one is a `RangeError`; `createFamily` needs a registered, unrevoked device; a public key is unique per user (identity-and-auth § First certificate); a deleted account takes no register, family, rotation or record change, but can still be revoked; `touch` takes a `familyId` and surfaces as `Device.lastActiveAt`; `isRevoked` is false for an unknown device.
For the Planner before 3c / P3-36 (additive port methods, not in this ticket's requirements): a provisional session has no `deviceId` for `createFamily`; families store no `jkt`; no family revoke for logout or password change; no `deactivate` or device cap; no signed revocation bytes; SSO accounts have no OPAQUE record for `create`.

### 2026-12-23 — Codex gpt-6.3-astra — Reviewer: CHANGES REQUESTED (372da83)

No fault in the memory adapter. The conformance suites miss: cross-user reads (1), partial token comparison (2),
an overwritten registration winner (3), incomplete OPAQUE CAS cases (4), method-level password types (5).

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Small, all changeable later. `max_diff_lines` 900: the fixes are tests.

- **Token freshness:** the caller draws every token from at least 32 random bytes, so a hash never comes back.
  Storage keeps no history of old hashes; the port comment says so.
- **Unknown hash:** stays `reuse_detected`. The caller has already checked the DPoP key, so only the device
  itself can end its own session this way.
- **OPAQUE record length:** checked at the HTTP boundary, not by the port. Fixtures use the real 192 bytes.
- **Deleted account:** families are disabled while `deletedAt` is set, not revoked, because the deletion can be
  cancelled. `touch` on a deleted account is ignored.
- **More than two concurrent rotations:** one `rotated`, the first loser `reuse_detected`, the rest `revoked`.
  The suite checks one winner and that no token of the family works afterwards.
- **Identical registration repeat:** P3-33b requirement 5, not here.

Revisit if: 3c needs to tell a lost response from a stolen token.

### 2026-12-23 — claude-sonnet-5-6 — Executor (fix round 1)

Fixed findings 1-5 and the OPAQUE fixtures (9, all 192 bytes) and applied the planner entry: port comments, `touch`
ignored on a deleted account (the one behaviour change), N-way rotation test. Each mutation named in the findings
failed the tests, or typecheck for the two plaintext `password` ones.
Readings: the N-way test checks one `rotated` and that no token works afterwards, not how the losers split between
`reuse_detected` and `revoked`; a future expected version is a `conflict`, like a stale one.

### 2026-12-23 — Codex gpt-6.3-astra — Reviewer: APPROVE (f7a93db)

Round 2. Findings 1-5 and 9 fixed; no blocking defect. 105 storage tests, typecheck and lint passed. Fixture
follow-ups moved to P3-33b. Orchestrator re-ran the gate (pass) and read the adapter and ports before the merge.
