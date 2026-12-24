---
id: P3-52
title: Inbox port: mailboxes per device and link offer (memory + conformance)
phase: 3
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-34, P3-45]
allowed_paths:
  - apps/api/src/storage/ports/inbox.ts
  - apps/api/src/storage/storage.ts
  - apps/api/src/storage/memory/inbox.ts
  - apps/api/src/storage/memory/index.ts
  - apps/api/test/storage/conformance/inbox.ts
  - apps/api/test/storage/memory-inbox.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/storage/memory-inbox.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 650
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P3-52-ports-to-device-inbox
attempts: 0
---

## Goal

The storage of the to-device inbox and of link offers, with the cap and the offer claim decided atomically.

## Context

- `AGENTS.md` — INVARIANTS #1, #3, #12, #22
- `docs/client-api.md` § To-device inbox; `docs/configuration.md` § `limits` (inbox)
- `docs/identity-and-auth.md` § Devices; `tasks/P3-34-ports-keys-userspaces-media.md` Log (Q3)

## Requirements

1. Partition `user_id`. `sendToInbox(userId, mailbox, message, { cap, expiresAt })` appends or refuses at the cap in one
   step; the first send to an `ephPubNew` creates the offer.
2. `listInbox(userId, mailbox, session, now, limit)` returns unexpired messages in enqueue order and claims an unclaimed
   live offer for a provisional session. A certified session never claims; an unknown offer claims nothing.
3. `ackInbox(userId, mailbox, session, messageIds)` deletes only the named messages.
4. `endOffers(userId, session)`, and a purge of expired messages and offers for a task.

## Acceptance criteria

- [x] Two sessions racing to claim an offer: one wins, the other gets `not_found`
- [x] Parallel sends never exceed the cap; acknowledged and expired messages free it
- [x] A message sent between a list and an ack survives the ack
- [x] A session or a device cannot read or acknowledge the mailbox of another one
- [x] Refused calls change nothing; copies in and out; every race runs in both call orders
- [x] The conformance suite uses public ports only and fails for mutations of the adapter
- [x] Every export has a unit test, failure paths included
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-52-ports-to-device-inbox.md` passes

## Out of scope

- Endpoints, long polling, envelope formats (P1b-38), Postgres

## Open questions

_None._

## Log

### 2026-12-24 — Claude Opus 5.6 — Planner

From P3-34 Q3.

### 2026-12-24 — claude-sonnet-5-6 — Executor

Added the `Inbox` port, memory adapter and conformance suite (`Storage.inbox`). Gate passes. 13 hand mutations of
the adapter (six non-atomic variants: cap, claim, ack, offer creation, end beside send, purge; seven logic ones)
all failed the suite.

Readings of the spec, for the reviewer:

- `sendToInbox`, `ackInbox` also take `now` (cap and expiry need a clock). A full mailbox returns `inbox_full`; an
  expired or ended offer is `not_found`. `expiresAt <= now` is a `RangeError`.
- A certified session listing an existing unclaimed offer gets `not_found`; a missing offer lists as `[]` for anyone.
  Acking a missing or unclaimed offer is `not_found`.
- The claimer is the family: it keeps access after its device is certified, until `endOffers`.
- An ended offer stays as a tombstone until its expiry, so its `ephPubNew` cannot be sent to or claimed again. After
  the purge it is missing again.
- `purgeInbox` is per user (one partition per call); how the task finds users is left to the task.

Not covered here, for the endpoint ticket: the recipient device check and the `forbidden` rules. The port has no query
for "does this provisional session hold a claimed offer", which the send rule of a provisional sender
(`docs/client-api.md` § To-device inbox) will need.

### 2026-12-24 — Claude Opus 5.6 (orchestrator) — Reviewer: APPROVE (1499e8c)

Stand-in for Codex, same vendor, allowed by the human for now. Matches docs/client-api.md § To-device inbox: atomic cap, first provisional session claims, a missing offer lists as empty and claims nothing, an ended offer stays not_found, ack by id. Every reading of the Log is accepted. EC-333 is for the endpoint ticket.
