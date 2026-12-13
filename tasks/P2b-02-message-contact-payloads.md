---
id: P2b-02
title: Zod payloads for message and contact records
phase: 2b
status: blocked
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
claimed_by:
branch:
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

- [ ] Valid and invalid examples for each schema
- [ ] Unknown keys rejected (`strict`)
- [ ] `scripts/ai/gate.sh tasks/P2b-02-message-contact-payloads.md` passes

## Out of scope

- Opening snapshot / balance adjustment payloads (depend on P1b-01)

## Open questions

May this schema-only ticket run before Phase 1b is done? It touches no crypto and no
server schema, but AGENTS.md says never skip a phase. Human: answer here, then set `todo` or
leave `blocked` until 1b is done.

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 2b).
