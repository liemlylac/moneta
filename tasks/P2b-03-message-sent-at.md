---
id: P2b-03
title: Add the author's sentAt to MessagePayload
phase: 2b
status: done
size: S
risk: low
tier: C
human_review: optional
depends_on: [P2b-02]
allowed_paths:
  - packages/schema/src/payload.ts
  - packages/schema/test/payload-chat.test.ts
allow_protected:
  - packages/schema/test/payload-chat.test.ts
verify:
  - pnpm -F @moneta/schema test
  - pnpm -F @moneta/schema typecheck
max_diff_lines: 120
roadmap: []
claimed_by: claude
branch: task/P2b-03-message-sent-at
attempts: 1
---

## Goal

A chat message carries the time its author sent it, inside the ciphertext, so clients never show
the server's `updated_at` as the message time (Q13).

## Context

- `AGENTS.md` — INVARIANTS #6, #27
- `docs/spaces.md` § Chat (payload `message`)
- `docs/client-verification.md` W13

## Requirements

1. `MessagePayload.sentAt`: required, integer milliseconds since the Unix epoch, non-negative, safe.
2. Update the P2b-02 tests for the required field (allowed above: the field is new and required by
   the spec change in Q13) and add tests for invalid values.

## Acceptance criteria

- [x] A message without `sentAt`, or with a float, negative or unsafe value, is rejected
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-03-message-sent-at.md` passes

## Log

- 2026-12-15: `sentAt` added (int, non-negative, safe); P2b-02 fixtures carry it; 4 rejection cases. Gate PASS vs `develop`. Merged into `develop`.
