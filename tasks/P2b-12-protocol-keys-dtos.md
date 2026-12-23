---
id: P2b-12
title: Protocol DTOs for the keys role (directory, backup, to-device inbox, escrow)
phase: 2b
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P2b-05b, P2b-07, P2b-11]
allowed_paths:
  - packages/protocol/src/keys.ts
  - packages/protocol/src/endpoints.ts
  - packages/protocol/src/index.ts
  - packages/protocol/test/keys.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/protocol --fail-if-no-match exec vitest run test/keys.test.ts --passWithNoTests=false
  - pnpm -F @moneta/protocol --fail-if-no-match test
  - pnpm -F @moneta/protocol --fail-if-no-match typecheck
max_diff_lines: 560
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P2b-12-protocol-keys-dtos
attempts: 0
---

## Goal

Every endpoint of `docs/client-api.md` § Keys — key upload and query, backup blob, revocation and
rotation publish, the to-device inbox (which also carries the device-link channel,
crypto-spec:131) and escrow registration / check — has its Zod DTOs and an entry in `ENDPOINTS`,
so Phase 3c″ and 3d implement them against one definition.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #12, #13, #15, #16, #23, #24, #27; Code conventions
- `docs/client-api.md` § Conventions, § Keys (P2b-05b) — the source of every field
- `docs/crypto-spec.md` § Device revocation, § Device link, § Recovery-key escrow (incl. the
  pepper transport of P2b-05a Q2), § SAS and QR, § JSON forms
- `docs/sync-protocol.md` § Errors, § Response bodies
- `packages/protocol/src/*` (P2b-10, P2b-11 patterns)
- `packages/schema/src/identity.ts` (P2b-07: signed objects, `BackupBlob`), `encoding.ts`

## Requirements

1. `src/keys.ts`: one `defineEndpoint` per § Keys endpoint, `role: 'keys'`, auth as client-api.md
   states; request bodies `strict()`, response bodies per § Response bodies; signed objects and
   `BackupBlob` reused from `@moneta/schema`; inbox ciphertexts and OPAQUE messages opaque
   base64url with the bounds client-api.md gives.
2. Append the list to `ENDPOINTS`; export through `src/index.ts`.
3. Table-driven tests as in P2b-11.

## Acceptance criteria

- [x] One `ENDPOINTS` entry per § Keys endpoint (a test lists the expected ids)
- [x] The key-directory answer schema rejects an unsigned or wrongly shaped device certificate,
      revocation or rotation; the escrow DTOs carry no password or recovery key in clear
      (INVARIANTS #11, #16)
- [x] Unit tests with failure paths for every DTO
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-12-protocol-keys-dtos.md` passes

## Out of scope

- Handlers, inbox storage, escrow lockout logic (Phase 3). If client-api.md is unclear on a
  field, set `blocked` with the question.

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner

Split from the first auth/keys DTO ticket in review round 1 (F12). `risk: high`: input validation
of key material and escrow.

### 2026-12-23 — Claude Sonnet 5.6 — Executor

`keys.ts` (17 endpoints), registry, export and tests written; typecheck, lint, format, tests and
`verify` pass. Blocked on the diff size alone (see Open questions). The ticket is tier A; run on
Sonnet as dispatched. No new library, so no OSS comparison.

Readings, all changeable:

- `keys.inboxList` answers `{ messages: unknown[] }` (at most 25); `parseInboxItem` checks each
  entry, as `PullPage` does, so one bad or newer-typed item never hides the others. It returns the
  `messageId` when readable, so the client can ack a rejected item.
- No ciphertext size bound: it is server configuration, refused as `message_too_large`, not
  `malformed_request`.
- No length bound on `devices` or the `Directory` lists: client-api.md gives none for them.
- Generic UUIDs (`messageId`, `pairId`) must be lowercase, any version.
- `sealedPepper`: 73 bytes with leading byte `0x02`, as `BackupBlob` checks its version.
- Ack `messageIds` must be distinct ("1–25 distinct IDs").
- The handler, not the schema, compares the path `deviceId` with the revocation, and signed objects'
  `userId` / `serverName` with each other; clients verify signatures and identifiers.
- Registry `auth: 'dpop'` does not record which calls allow a provisional session (Phase 3).

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Small, process only: diff size → A, `max_diff_lines` 560. The excess is tests the acceptance criteria ask for.
Revisit if: the reviewer finds the diff too large.

### 2026-12-23 — Codex — Reviewer: APPROVE (d0db0b8)

All 17 Keys endpoints match the catalogue; one-by-one inbox parsing is supported by client-api.md. Edge cases EC-268 and EC-269.
