---
id: P3-34
title: Keys, UserSpaces and Media ports (memory + conformance): key directory, to-device inbox, escrow counter
phase: 3
status: blocked
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-33, P3-33b, P2b-05a, P2b-05b, P2b-05c, P2b-12]
allowed_paths:
  - apps/api/src/storage/ports/keys.ts
  - apps/api/src/storage/ports/user-spaces.ts
  - apps/api/src/storage/ports/media.ts
  - apps/api/src/storage/storage.ts
  - apps/api/src/storage/memory/keys.ts
  - apps/api/src/storage/memory/user-spaces.ts
  - apps/api/src/storage/memory/media.ts
  - apps/api/src/storage/memory/index.ts
  - apps/api/test/storage/conformance/keys.ts
  - apps/api/test/storage/conformance/user-spaces.ts
  - apps/api/test/storage/conformance/media.ts
  - apps/api/test/storage/memory-keys-media.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/storage/memory-keys-media.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 650
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P3-34-ports-keys-userspaces-media
attempts: 0
---

## Goal

The per-user ports that live in the `keys` role's credentials and the user index: key directory
(UMK/UEK public keys, cross-signatures, device certs), to-device inbox, escrow `pepper` and its
attempt counter, `UserSpaces` index entries and `Media` object metadata with a quota counter.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #1, #12, #13, #16, #22
- `docs/server.md` § Storage ports (ports table: `Keys`, `UserSpaces`, `Media`; conformance list incl. the escrow attempt-counter race), § Least privilege
- `docs/crypto-spec.md` § Recovery-key escrow (`pepper`, 10-attempt lockout), § Cross-signing other users, § Device certificate
- `docs/client-api.md` § Keys, § Escrow, § Media (P2b-05b / P2b-05c); `packages/protocol/src/keys.ts` (P2b-12)
- `docs/sync-protocol.md` § Listing spaces (what `UserSpaces` must answer)
- `apps/api/src/storage/*` (P3-31, P3-33) — errors, harness, `OutboxWriter`

## Requirements

1. `Keys`: `putUserKeys` (UMK public key, UEK public key and their binding as opaque signed
   bytes, insert-if-absent plus versioned replace), `getUserKeys`, `putCrossSignature`,
   `listCrossSignatures(forUserId)`, `putDeviceCert`/`listDeviceCerts`, to-device inbox
   (`append`, `read(afterId, limit)`, `delete(upToId)`), escrow in two pairs, **active** and **pending** (`docs/crypto-spec.md` § Setup, password
   change and restore): `putPendingEscrow({ opaqueRecord, pepper })` stores the escrow password's OPAQUE
   registration record (credential identifier `escrow:<user_id>`, a second registration besides the login
   one, `docs/crypto-spec.md` § Recovery-key escrow) next to its `pepper`, under a server-generated pair id; it replaces only an older pending pair,
   never the active one, and leaves the attempt counter alone. `confirmPendingEscrow(userId, pairId)`
   atomically makes that pending pair active, deletes the old pair and resets the counter; another
   pair id is `conflict`, and confirming the pair that is already active is a no-op.
   `getEscrow` → `{ active?, pending?, attempts }`. `recordWrongAttempt(userId, max)` is one atomic
   counter for both pairs: at `max` it deletes both peppers and reports `locked`; `resetAttempts` only
   after a successful check of the active pair). Lowering `max`
   later never revives attempts.
2. `UserSpaces` (partition `user_id`): `add`, `remove`, `list(userId, afterCursor, limit)`; every
   mutation is idempotent so the outbox can replay it.
3. `Media`: `put(userId, object)`, `get`, `delete`, `addToQuota(userId, bytes, quota)` atomic
   check-and-increment (fails `conflict` over quota), `pendingCount`.
4. `Storage` gains `keys`, `userSpaces`, `media`; memory adapter implements them.

## Acceptance criteria

- [ ] Escrow race: with `max = 3` and 10 parallel wrong attempts, exactly 3 are counted, the `pepper` is deleted once, later checks report `locked`, a correct attempt after lock cannot revive it
- [ ] `addToQuota` race: parallel adds that would exceed the quota — the sum never exceeds it
- [ ] `UserSpaces.add` twice / `remove` of a missing entry are no-ops; `list` is stable under concurrent adds (cursor test)
- [ ] `putPendingEscrow` stores and returns the escrow OPAQUE record as opaque bytes, separate from the login record of `Users`
- [ ] A pending pair without a confirm leaves the active pair and the attempt counter unchanged; a newer
      setup replaces only the pending pair
- [ ] `confirmPendingEscrow`: promotes, deletes the old pair and resets the counter as one unit; two
      parallel confirms are safe; a confirm racing a newer setup never promotes the newer pair; a
      repeated confirm is a no-op
- [ ] Wrong attempts on the active and the pending pair share one cap; at the cap both peppers are gone
- [ ] After a lockout a new pending pair can be stored, checked and confirmed; the confirm resets the
      counter; one wrong attempt before that deletes the pending `pepper` again
- [ ] to-device `read` after `delete(upToId)` returns only newer entries
- [ ] Every function, class and schema this ticket exports has a unit test, failure paths included
- [ ] `scripts/ai/gate.sh tasks/P3-34-ports-keys-userspaces-media.md` passes

## Out of scope

- Endpoints, OPAQUE and `pepper` sealing (3c″), attachments driver (3g), Postgres

## Open questions

Requirements 1 to 3 predate the decisions P2b-05a T1, T2 and Q12 (2026-12-22 evening) and the
catalogue P2b-05b (2026-12-23); the only later edit of this ticket changed `depends_on`.
`UserSpaces` (requirement 2) has no open question and can be split out.

**Q1. Escrow pairs.** `crypto-spec.md` § Setup and `server.md` § Storage ports keep the active pair and
at most 3 pending ones. Requirement 1 and the criterion "a newer setup replaces only the pending pair"
keep one.

- (A) Follow the spec: "`putPendingEscrow(userId, { opaqueRecord, pepper }, keepPairId?)` adds a
  pending pair; beyond 3 it drops the oldest pending pair that is not `keepPairId`.
  `confirmPendingEscrow(userId, pairId)` makes that pair active and deletes every pair created before
  it; later pending pairs stay. `getEscrow` returns `{ active?, pending: Pair[], attempts }`.
  `deleteEscrow(userId)` removes every pair (turn-off)."
- (B) Keep one pending pair: "a new setup replaces the pending pair." This needs a `risk: high` spec
  ticket first, and brings back the loss T1 closed (the cloud value names a dropped pair).

**Q2. Attempt counter.** `crypto-spec.md` § Setup charges an attempt when the check starts; requirement 1
counts it after a wrong answer (`recordWrongAttempt`, `resetAttempts`), so abandoned exchanges would be
free and parallel starts unmetered.

- (A) "`chargeAttempt(userId, max)`: atomically, below `max` add 1 and report `charged`; at or above
  `max` delete every `pepper`, set the counter to `max - 1` and report `locked`.
  `refundAttempt(userId)` (finished check of a pending pair) subtracts 1, never below 0.
  `resetAttempts(userId)` (finished check of the active pair); a confirm also resets to 0." The first
  criterion becomes: of 10 parallel starts with `max = 3`, 3 are charged.
- (B) As (A), but a charge has an identity: "`chargeAttempt` returns a charge ID and `refundAttempt`
  takes back only that charge, once, and nothing if the counter was reset since." Stricter: under (A)
  a pending check that finishes after a reset also takes back a later, unrelated charge.

**Q3. To-device inbox.** `client-api.md` § To-device inbox has a mailbox per device or per link offer
(`ephPubNew`), an atomic claim of the offer by one provisional session, expiry, a message cap
(`inbox_full`) and ack of named `messageId`s. Requirement 1 has one inbox per user with
`delete(upToId)`, which would delete messages the client has not listed.

- (A) "`sendToInbox(userId, mailbox, message, { cap, expiresAt })` appends, or refuses at the cap, in
  one step (the first send to an `ephPubNew` creates the offer); `listInbox(userId, mailbox, session,
now, limit)` returns unexpired messages in enqueue order and claims an unclaimed offer for a
  provisional session; `ackInbox(userId, mailbox, session, messageIds)`; `endOffers(userId, session)`."
  In its own ticket, split out of this one (diff size).
- (B) "The port is `append`, `read(limit)`, `delete(messageIds)` per mailbox; offers, claims and the
  cap move to another port or ticket." The cap and the claim then need their own atomic operation, or
  they race.

**Q4. Cross-signatures.** Requirement 1 stores `putCrossSignature` / `listCrossSignatures(forUserId)`.
`crypto-spec.md` § Cross-signing and `client-api.md` § Directory keep them inside the signer's encrypted
personal space; `server.md` § Storage ports lists them under `Keys`. A server table would tell the
server who verified whom (server schema).

- (A) "`Keys` has no cross-signature operation or table; they are records of kind `cross_sign`."
  `server.md` is corrected in a spec ticket.
- (B) "The server stores cross-signatures as opaque signed bytes in the signer's partition." This needs
  a `risk: high` spec ticket saying what the server may learn.

**Q5. Atomic key upload, backup and rotation.** `server.md` § Storage ports and `client-api.md`
§ Directory and backup require one user-partition operation for first upload (UMK, UEK binding, backup
blob, certificate, device enrollment) and one for rotation (also conditional on the active device set).
Requirement 1 has `putUserKeys` without a backup blob, and `putDeviceCert` / `listDeviceCerts`, a second
copy of what `Devices` already holds. `ports/devices.ts` and `memory/devices.ts` are not in
`allowed_paths`.

- (A) "`Devices` stays the only owner of certificates and revocations. `Keys` gains
  `initialize(userId, { umkPub, uekBinding, backupBlob }, device, cap)` and `rotate(userId, ...)`, which
  write the shared user partition in one step, and `putBackup(userId, umkPub, backupBlob)`
  (`conflict` for a stale UMK)." `allowed_paths` adds `memory/users.ts` and `memory/devices.ts`;
  rotation goes to its own ticket.
- (B) "`Keys` stores keys only (`putUserKeys` insert-if-absent and versioned replace, backup blob
  included); `putDeviceCert` / `listDeviceCerts` are dropped; a later `risk: high` ticket adds the
  atomic first upload and rotation." No endpoint may compose them from two calls.

**Q6. Media by object ID.** `server.md` partitions `Media` by `user_id`, but `media.presignDownload`
(`client-api.md` § Media) serves any certified caller who names an `objectId`, so the uploader's
partition is unknown, and rule 1 forbids a scan. The same section also needs completion that excludes
purge, release of quota on delete, the pending-upload cap and period limits, checked with the
reservation; `put` followed by `addToQuota` cannot do that atomically.

- (A) "A lookup `object_id -> user_id` (keyed by `object_id`) is written before the object; `Media`
  stays in the uploader's partition with `reserve(userId, object, limits)`, `complete`, `get`, `delete`
  (frees quota), `purgeExpired(userId, olderThan)`."
- (B) "Object metadata is partitioned by `object_id` and the quota counter by `user_id`; reservation
  and release cross partitions through the outbox." The quota is then not exact in one step.

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3b. Separate from P3-33 so the two can be reviewed (and quota-limited) independently.

### 2026-12-22 — Claude — Planner (review round 1)

Depends on P2b-05c (its client-api sections are cited); `putEscrow` carries the escrow OPAQUE record.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 8: already ordered after P3-33; the chain is P3-31, P3-35, P3-35b, P3-33, P3-34. Finding 9 applied.

### 2026-12-22 — Claude Opus 5.6 — Planner (review round 3)

Blocker of round 3: the port had one escrow record, so a crash during a password change would have
destroyed the working escrow. It now follows P2b-05a decision R4 (active and pending pairs).

### 2026-12-24 — claude-sonnet-5-6 — Executor

Blocked before implementing: Q1 to Q6 under Open questions concern escrow, keys and the server schema.
No source or test file changed, so the gate's typecheck, lint and tests were not run; `attempts` stays 0.
For the Planner: the answers likely need a split (escrow and keys; inbox; media; `UserSpaces`), 650
lines is too small for all of it, and P3-36 and P3-37b depend on this ticket's shapes.
