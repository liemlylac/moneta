---
id: P3-52
title: Inbox port: mailboxes per device and link offer (memory + conformance)
phase: 3
status: in-progress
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

- [ ] Two sessions racing to claim an offer: one wins, the other gets `not_found`
- [ ] Parallel sends never exceed the cap; acknowledged and expired messages free it
- [ ] A message sent between a list and an ack survives the ack
- [ ] A session or a device cannot read or acknowledge the mailbox of another one
- [ ] Refused calls change nothing; copies in and out; every race runs in both call orders
- [ ] The conformance suite uses public ports only and fails for mutations of the adapter
- [ ] Every export has a unit test, failure paths included
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P3-52-ports-to-device-inbox.md` passes

## Out of scope

- Endpoints, long polling, envelope formats (P1b-38), Postgres

## Open questions

_None._

## Log

### 2026-12-24 — Claude Opus 5.6 — Planner

From P3-34 Q3.
