---
id: P2b-09
title: Envelope v2 and record stub matching the server tables; retire the v1 envelope and log fields
phase: 2b
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P2b-04, P2b-06]
allowed_paths:
  - packages/schema/src/envelope.ts
  - packages/schema/test/envelope.test.ts
  - packages/sync-core/src/*
  - packages/observability/src/redact.ts
  - packages/observability/test/redact.test.ts
  - packages/observability/README.md
allow_protected:
  - packages/schema/test/envelope.test.ts
  - packages/observability/test/redact.test.ts
verify:
  - pnpm -F @moneta/schema exec vitest run test/envelope.test.ts --passWithNoTests=false
  - pnpm -F @moneta/observability test
  - pnpm -F @moneta/sync-core typecheck
  - test -z "$(grep -rnE 'wallet_id|walletId|key_version|keyVersion' packages/schema/src packages/sync-core/src packages/observability/src packages/observability/README.md)"
max_diff_lines: 450
roadmap:
  - Envelope v2 matching the server table 1-to-1
claimed_by: codex
branch: task/P2b-09-envelope-v2-retire-v1
attempts: 0
---

## Goal

`packages/schema` describes a stored record exactly as the server stores it: `Envelope` is the
`records` row and `RecordStub` the `record_stubs` row, field for field (INVARIANT #1 — a field
added here is a server column). The v1 envelope (`walletId`, `keyVersion`, `deviceId`) and the v1
log fields `wallet_id` / `key_version` (EC-119) are removed, so nothing v1 is left outside
`docs/archive/`.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #1, #3, #5, #7, #10, #22, #27; § Transition
- `docs/crypto-spec.md` § Envelope (the two `create table` statements), § Record format,
  § JSON forms
- `docs/sync-protocol.md` § Record entries, § Push (P2b-04)
- `packages/schema/src/envelope.ts`, `packages/schema/test/envelope.test.ts` (v1, replaced here),
  `packages/schema/src/encoding.ts` (P2b-06)
- `packages/sync-core/src/engine.ts`, `conflict.ts` (stubs typed against the v1 `Envelope`)
- `packages/observability/src/redact.ts` (`SAFE_LOG_FIELDS`), `test/redact.test.ts`, `README.md`
- `tasks/EDGE-CASES.md` EC-119; `tasks/QUESTIONS.md` "P1b-21 — Q2"

## Requirements

1. `src/envelope.ts` (no new file, so `src/index.ts` is untouched): `Envelope` = the row entry
   and `RecordStub` = the stub entry of sync-protocol § Record entries, both `strict()`, with the
   encodings and bounds of crypto-spec § JSON forms (`prevHash` 32, `nonce` 24, `signature` 64,
   `ciphertextHash` 32 bytes; `ciphertext` 16 + 256·k bytes; `format` and `schemaVersion`
   1 … 32767; `version` 1 … 2³¹ − 1; `epoch` 0 … 2³¹ − 1; `seq`, `devSeq` 1 … 2⁵³ − 1;
   RFC 3339 timestamps; `deletedAt` nullable). `seq` is required (a stored row always has one).
   Use `base64urlBytes` from `src/encoding.ts` (P2b-06); do not edit `encoding.ts` here.
2. Rewrite `test/envelope.test.ts` for v2 (allowed above): the key set of `Envelope` equals the
   camelCase of the `records` columns and that of `RecordStub` the `record_stubs` columns,
   written out in the test from crypto-spec § Envelope; a banned field (`amount`, `body`, …) is
   **rejected**, not stripped; every bound and length above has a failing case.
3. `packages/sync-core/src/*`: rename `walletId` parameters to `spaceId` and update the doc
   comments to v2 terms (types and comments only; the functions stay `not implemented`).
4. `packages/observability`: remove `wallet_id` and `key_version` from `SAFE_LOG_FIELDS` and the
   comment; update `redact.test.ts` fixtures to the v2 names (`space_id`, `epoch`) keeping every
   assertion's intent, and add a test that `wallet_id` is now scrubbed like any unknown key.
   The case at `redact.test.ts:122` ("does not redact the permitted fields, even though
   `key_version` contains "key"") cannot survive: once `key_version` leaves the allow-list, the
   `key` substring rule redacts it. Rename it and rewrite it over v2 fields (e.g. `space_id`,
   `epoch`, `author_device_id`, `seq`), and add a case that `key_version` is now redacted;
   update `README.md` to list exactly the INVARIANT #3 fields.

## Acceptance criteria

- [ ] Key-set tests pin `Envelope` and `RecordStub` to the two tables
- [ ] Failure cases for every bound, every byte length, unknown keys and a banned field
- [ ] The `test -z "$(grep …)"` verify command passes (no v1 name left in the three packages)
- [ ] EC-119 set to `fixed P2b-09` is left for the orchestrator (this ticket may not edit
      `EDGE-CASES.md`); say so in the Log
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-09-envelope-v2-retire-v1.md` passes
- [ ] ROADMAP item "Envelope v2 matching the server table 1-to-1" ticked in the same commit

## Out of scope

- Push / pull DTOs and the byte codecs (P2b-10), the sync engine (Phase 5), `apps/api`.

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner

Created from ROADMAP Phase 2b, with the v1 retirement planned in AGENTS.md § Transition and
EC-119. Runs in parallel with P2b-07 and P2b-08 (no shared path; `index.ts` already exports
`envelope.ts`); after P2b-06 for the base64url helper. Review round 1: the `redact.test.ts:122`
case is named for the executor (allowed through `allow_protected`).
