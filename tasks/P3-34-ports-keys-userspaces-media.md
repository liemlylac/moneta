---
id: P3-34
title: UserSpaces and escrow ports (memory + conformance): user index, escrow pairs, attempt counter
phase: 3
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-33, P3-33b, P2b-05a, P2b-05b, P2b-05c, P2b-12]
allowed_paths:
  - apps/api/src/storage/ports/keys.ts
  - apps/api/src/storage/ports/user-spaces.ts
  - apps/api/src/storage/storage.ts
  - apps/api/src/storage/memory/keys.ts
  - apps/api/src/storage/memory/user-spaces.ts
  - apps/api/src/storage/memory/index.ts
  - apps/api/test/storage/conformance/keys.ts
  - apps/api/test/storage/conformance/user-spaces.ts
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
attempts: 1
---

## Goal

The user index (`UserSpaces`) and the escrow part of `Keys`: OPAQUE record, `pepper` pairs and the attempt counter.
Split on 2026-12-24: key upload and rotation are P3-51, the inbox P3-52, `Media` P3-53.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #1, #12, #13, #16, #22
- `docs/server.md` § Storage ports (ports table: `Keys`, `UserSpaces`, `Media`; conformance list incl. the escrow attempt-counter race), § Least privilege
- `docs/crypto-spec.md` § Recovery-key escrow (`pepper`, 10-attempt lockout), § Cross-signing other users, § Device certificate
- `docs/client-api.md` § Keys, § Escrow, § Media (P2b-05b / P2b-05c); `packages/protocol/src/keys.ts` (P2b-12)
- `docs/sync-protocol.md` § Listing spaces (what `UserSpaces` must answer)
- `apps/api/src/storage/*` (P3-31, P3-33) — errors, harness, `OutboxWriter`

## Requirements

1. `UserSpaces` (partition `user_id`): `add`, `remove`, `list(userId, afterCursor, limit)`; every mutation is
   idempotent so the outbox can replay it.
2. `Keys`, escrow pairs (crypto-spec § Setup, password change and restore): one active pair and at most 3 pending.
   `putPendingEscrow(userId, { opaqueRecord, pepper }, keepPairId?)` adds a pending pair under a server-generated id;
   beyond 3 it drops the oldest pending pair that is not `keepPairId`. It never touches the active pair or the counter.
   `confirmPendingEscrow(userId, pairId)` makes that pair active, deletes every pair created before it, keeps later
   pending ones and resets the counter; an unknown id is `conflict`, the already active id a no-op.
   `getEscrow` returns `{ active?, pending, attempts }`; `deleteEscrow(userId)` removes every pair (turn-off).
3. `Keys`, attempts: `chargeAttempt(userId, max)` runs when a check starts. Below `max` it adds 1 and returns a charge
   id; at or above `max` it deletes every `pepper`, sets the counter to `max - 1` and reports `locked`.
   `refundAttempt(userId, chargeId)` (a finished check of a pending pair) takes back only that charge, once, and
   nothing if the counter was reset since. `resetAttempts` follows a finished check of the active pair.
   `lockEscrow` or an equivalent covers the wrong or abandoned attempt that reaches the cap; take its exact
   effect from the spec and say in the Log how the caller uses it.
4. `Storage` gains `keys` and `userSpaces`; the memory adapter implements them.

## Acceptance criteria

- [x] Charge race: with `max = 3` and 10 parallel starts, exactly 3 are charged, every `pepper` is deleted once
- [x] Lowering `max` later never revives attempts; an abandoned check stays charged
- [x] A refund after a reset, a second refund and a refund of an unknown id change nothing
- [x] A new pair leaves the active pair and the counter unchanged; the 4th pending pair drops the oldest one that is
      not `keepPairId`
- [x] `confirmPendingEscrow` promotes, deletes older pairs and resets as one unit; parallel confirms and a confirm
      racing a newer setup are safe; later pending pairs stay
- [x] After a lockout a new pending pair can be stored, checked and confirmed, as the spec describes
- [x] The escrow OPAQUE record is stored as opaque bytes, separate from the login record of `Users`
- [x] `UserSpaces.add` twice and `remove` of a missing entry are no-ops; `list` is stable under concurrent adds
- [x] Every function, class and schema this ticket exports has a unit test, failure paths included
- [x] `scripts/ai/gate.sh tasks/P3-34-ports-keys-userspaces-media.md` passes

## Out of scope

- Endpoints, OPAQUE and `pepper` sealing (3c″), Postgres; P3-51, P3-52, P3-53

## Open questions

_None._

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

### 2026-12-24 — Claude Sonnet 5.6 — Executor

Blocked without code: requirements 1 to 3 were older than P2b-05a T1, T2, Q12 and the catalogue P2b-05b. Six questions.

### 2026-12-24 — Claude Opus 5.6 — Planner (autonomous decision)

All six are small: the newer spec already answers them, and the ports can change later. Premises read in the files.

- Q1 (A): up to 3 pending pairs with `keepPairId`; a confirm deletes older pairs only (`docs/crypto-spec.md:204-210`).
- Q2 (B): a charge has an id. The spec says a pending check "only takes back its own charge" (`:219`); under (A) a late
  refund could take back another charge and give a guesser one more attempt.
- Q3 (A): mailbox per device or offer, atomic cap and claim, ack by message id (`docs/client-api.md:216-247`) → P3-52.
- Q4 (A): no cross-signature on the server; it would learn who verified whom (`docs/client-api.md:200`) → P3-50 fixes
  `docs/server.md:245`.
- Q5 (A): `Devices` stays the only owner of certificates; first upload and rotation are one write each → P3-51.
- Q6 (A): `object_id -> user_id` lookup written first, `Media` in the uploader's partition (`docs/client-api.md:411`) → P3-53.

Rejected: Q2 (A) for the extra attempt; the other (B) options need a spec change or lose atomicity.
Revisit if: a load test shows the per-user write of a reservation is a bottleneck.

### 2026-12-24 — Claude Sonnet 5.6 — Executor

Implemented `Keys` (escrow) and `UserSpaces` ports, memory adapters and conformance suites. The five
race paths (charge, put, confirm, refund, add) were each made non-atomic by hand; a test failed every time.

- No `lockEscrow`: `chargeAttempt` is the equivalent. The spec deletes every `pepper` "at the latest at the
  next check start" and an abandoned exchange cannot be reported. Caller: charge before answering a check
  start; `locked` -> `escrow_locked`, `no_pair` -> `not_found`; at finish read the pair again (it may be gone),
  then `refundAttempt` (pending pair) or `resetAttempts` (active pair). An eager delete on a wrong finish
  would race a confirm or reset.
- Reading: a start with no pair held is not a check, so it is not charged (`no_pair`). Without this, the
  spec's `max - 1` would charge the 5th of 10 parallel starts again (6 charges, not 3). The cap is checked
  first. The caller still checks that the named pair is held.
- Reading: a lockout clears outstanding charges, like a reset. `deleteEscrow` keeps counter and charges
  (only a finished check of the active pair or a confirm resets).
- `pairId` and charge ids are `uuidv7()` from `@moneta/schema` (no crypto call in `apps/api`).
- `UserSpaces` holds space IDs only, paged by ID; `homeServer` of a remote space is left to federation.
  An entry added behind the cursor shows up on the next full listing.
- Review: the lockout path in `memory/keys.ts` and the `no_pair` reading.

### 2026-12-24 — Claude Opus 5.6 (orchestrator) — Reviewer: APPROVE (70a59e6)

Stand-in for Codex, same vendor, allowed by the human for now. The attempt counter follows crypto-spec § Setup, password change and restore: charged at start, refunded once, every pepper gone at the cap, one attempt left for a new setup. no_pair charges nothing and is accepted: the caller maps it to not_found. uuidv7 pair ids are accepted. Eight further mutations all fail the tests.
