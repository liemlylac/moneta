---
id: P3-34
title: Keys, UserSpaces and Media ports (memory + conformance): key directory, to-device inbox, escrow counter
phase: 3
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-33, P2b-05b, P2b-05c, P2b-12]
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
claimed_by:
branch:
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
   (`append`, `read(afterId, limit)`, `delete(upToId)`), escrow (`putEscrow({ opaqueRecord, pepper, … })` stores the escrow password's OPAQUE
   registration record (credential identifier `escrow:<user_id>`, a second registration besides the login
   one, `docs/crypto-spec.md` § Recovery-key escrow) next to the sealed `pepper`; `getEscrow`,
   `recordWrongAttempt(userId, max)` atomic increment that deletes the `pepper` when the count
   reaches `max` and reports `locked`, `resetAttempts` only on a successful check). Lowering `max`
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
- [ ] `putEscrow` stores and returns the escrow OPAQUE record as opaque bytes, separate from the login record of `Users`; replacing the escrow rotates `pepper` and resets the attempt counter
- [ ] to-device `read` after `delete(upToId)` returns only newer entries
- [ ] Every function, class and schema this ticket exports has a unit test, failure paths included
- [ ] `scripts/ai/gate.sh tasks/P3-34-ports-keys-userspaces-media.md` passes

## Out of scope

- Endpoints, OPAQUE and `pepper` sealing (3c″), attachments driver (3g), Postgres

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3b. Separate from P3-33 so the two can be reviewed (and quota-limited) independently.

### 2026-12-22 — Claude — Planner (review round 1)

Depends on P2b-05c (its client-api sections are cited); `putEscrow` carries the escrow OPAQUE record.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 8: already ordered after P3-33; the chain is P3-31, P3-35, P3-35b, P3-33, P3-34. Finding 9 applied.
