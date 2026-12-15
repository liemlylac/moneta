---
id: P2b-02
title: Zod payloads for message and contact records
phase: 2b
status: done
size: S
risk: low
tier: C
human_review: optional
depends_on: []
allowed_paths:
  - packages/schema/src/payload.ts
  - packages/schema/src/index.ts
  - packages/schema/test/payload-chat.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/schema exec vitest run test/payload-chat.test.ts
max_diff_lines: 250
roadmap: []
claimed_by: Claude Opus 5.5
branch: task/P2b-02-message-contact-payloads
attempts: 0
---

## Goal

Decrypted chat and contact records are validated like every other payload.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/spaces.md` § Chat (message payload)
- `docs/identity-and-auth.md` § Contacts
- `packages/schema/src/payload.ts`

## Requirements

1. `MessagePayload`: `{ body, replyTo?, mentions?, attachments[], txRef? }`; ids are UUIDs.
2. `ContactPayload`: `{ userId, serverName, umkPub, verified, pinnedAt }` (field names to
   confirm against the spec; ask if unclear).

## Acceptance criteria

- [x] Valid and invalid examples for each schema
- [x] Unknown keys rejected (`strict`)
- [x] `scripts/ai/gate.sh tasks/P2b-02-message-contact-payloads.md` passes

## Out of scope

- Opening snapshot / balance adjustment payloads (depend on P1b-01)

## Open questions

May this schema-only ticket run before Phase 1b is done? It touches no crypto and no
server schema, but AGENTS.md says never skip a phase. Asked as `tasks/QUESTIONS.md` Q2.

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 2b).

### 2026-12-15 — Claude Opus 5.5 — Executor

Added `MessagePayload` and `ContactPayload` (both `strict`, with a `kind` literal like the wallet
payloads) plus `UserId`, `ServerName` and `UserRef` to `packages/schema/src/payload.ts`. The
attachment shape is extracted as `Attachment` and reused by `TransactionPayload` (no behaviour
change). 15 tests.

Choices the spec leaves open — reviewer please check:

- `mentions` are `{ userId, serverName }` (user ids are `u_<base32>`, not UUIDs); max 50.
- Body ≤ 10 000 characters; an empty body is allowed only with an attachment; ≤ 20 attachments.
- `umkPub` is 32 bytes as unpadded base64url (43 characters), per crypto-spec § Encodings.
- `ContactPayload` keeps the ticket's fields; P1b-01 makes trust `pinned` → `verified` → back to
  `pinned` on a rotation, which `verified: boolean` already expresses.
- Neither schema is added to the v1 `RecordPayload` union: chat and personal-space kinds belong to
  the v2 payload set (2b).
- 2026-12-15: Merged into `main` with the human's OK.
