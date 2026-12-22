---
id: P2b-08b
title: Zod payload for the linked_chat record kind
phase: 2b
status: review
size: S
risk: medium
tier: B
human_review: optional
depends_on: [P2b-05a, P2b-08]
allowed_paths:
  - packages/schema/src/payload.ts
  - packages/schema/src/index.ts
  - packages/schema/test/linked-chat.test.ts
  - packages/schema/test/payload-v2.test.ts
allow_protected:
  - packages/schema/test/payload-v2.test.ts
verify:
  - pnpm -F @moneta/schema exec vitest run test/linked-chat.test.ts --passWithNoTests=false
  - pnpm -F @moneta/schema typecheck
max_diff_lines: 160
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P2b-08b-schema-linked-chat
attempts: 1
---

## Goal

`linked_chat` (P2b-05a decision R2) validates like every other ledger record kind.

## Context

- `AGENTS.md` — INVARIANTS #14, #27
- `docs/spaces.md` § Spaces and § Wallet payloads; `docs/crypto-spec.md` § Record kinds (after P2b-05a)
- `packages/schema/src/payload.ts` (`RecordPayload`, `RECORD_KINDS`, after P2b-08)

## Requirements

1. `LinkedChatPayload`: strict `{ kind: "linked_chat", chatSpaceId }`, `chatSpaceId` a canonical
   lowercase UUIDv7. Add it to `RecordPayload` and `RECORD_KINDS`.
2. Trust in the link (admin of both spaces) is a client rule and stays out of the schema; say so in
   the Log.

## Acceptance criteria

- [x] Unit tests: valid payload, unknown key, missing id, UUIDv4, upper case, and dispatch through
      `RecordPayload`
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-08b-schema-linked-chat.md` passes

## Out of scope

- Mirroring logic (Phase 5 client tickets)

## Open questions

_None._ Question 1 is answered in the last Log entry.

## Log

### 2026-12-22 — Claude Opus 5.6 — Planner

Created from the P2b-05a decision round, separate from P2b-08 so that ticket need not wait for the spec.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Blocked (open question 1). One gate run; the failure is structural, so no retries. The finished code
and `test/linked-chat.test.ts` are on `task/P2b-08b-schema-linked-chat-wip`, kept off this branch so
P2b-17 can stack on a green head. With the edit of option A applied temporarily, every gate step
passed except the two scope checks on that file. Seven mutations of the new rule were each caught.
`chatSpaceId` is checked for form only: trust in the link (the author is admin of both spaces) is a
client rule and stays out of the schema.

### 2026-12-22 — Claude Opus 5.6 — Planner (small decision)

Question 1 → A. The pinned list exists to make a new kind a deliberate edit, and this ticket is that
edit: add the `linked_chat` fixture and the one word, nothing else in that file. B would make
`RECORD_KINDS` disagree with crypto-spec § Record kinds.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Applied option A: brought the code over from the wip branch and added the one fixture and one word to
`payload-v2.test.ts`. The P2b-17 rules in `payload.ts` are unchanged.
