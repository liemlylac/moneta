---
id: P2b-12
title: Protocol DTOs for the keys role (directory, backup, to-device inbox, escrow)
phase: 2b
status: in-progress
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
max_diff_lines: 400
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

- [ ] One `ENDPOINTS` entry per § Keys endpoint (a test lists the expected ids)
- [ ] The key-directory answer schema rejects an unsigned or wrongly shaped device certificate,
      revocation or rotation; the escrow DTOs carry no password or recovery key in clear
      (INVARIANTS #11, #16)
- [ ] Unit tests with failure paths for every DTO
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-12-protocol-keys-dtos.md` passes

## Out of scope

- Handlers, inbox storage, escrow lockout logic (Phase 3). If client-api.md is unclear on a
  field, set `blocked` with the question.

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner

Split from the first auth/keys DTO ticket in review round 1 (F12). `risk: high`: input validation
of key material and escrow.
