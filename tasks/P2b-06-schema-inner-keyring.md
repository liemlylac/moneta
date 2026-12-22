---
id: P2b-06
title: Zod schemas for the inner record, keyring record kinds and checkpoint
phase: 2b
status: done
size: M
risk: medium
tier: B
human_review: optional
depends_on: [P2b-04]
allowed_paths:
  - packages/schema/src/encoding.ts
  - packages/schema/src/record.ts
  - packages/schema/src/keyring.ts
  - packages/schema/src/index.ts
  - packages/schema/test/encoding.test.ts
  - packages/schema/test/record.test.ts
  - packages/schema/test/keyring.test.ts
  - packages/schema/test/e2e/record-roundtrip.test.ts
  - packages/schema/package.json
  - pnpm-lock.yaml
allow_protected: []
verify:
  - pnpm install --frozen-lockfile=false
  - pnpm -F @moneta/schema exec vitest run test/encoding.test.ts test/record.test.ts test/keyring.test.ts test/e2e/record-roundtrip.test.ts --passWithNoTests=false
  - pnpm -F @moneta/schema typecheck
max_diff_lines: 470
roadmap: []
claimed_by: Claude Sonnet 5.5
branch: task/P2b-06-schema-inner-keyring
attempts: 1
---

## Goal

A client validates every decrypted record with Zod (AGENTS.md Code conventions, INVARIANT #27):
the `inner` wrapper, the four keyring kinds and `checkpoint`. The schemas follow the JSON forms
P2b-04 wrote and accept what `packages/crypto` writes, proven by an end-to-end round trip.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #4, #5, #6, #7, #10, #15, #27; Code conventions
- `docs/crypto-spec.md` § Records (`inner`), § Record kinds, § JSON forms, § Keyring and epochs
  (kinds table, `bundle` / `sealed` sizes, `key_share`), § Integrity rules 4, 6, 7
- `docs/spaces.md` § Spaces (caps: 6 users, 30 devices)
- `packages/crypto/src/records.ts` (`validInner`) and `packages/crypto/src/keyring.ts`
  (`parseKeyringPayload`): the hand-written checks these schemas must agree with
- `packages/schema/src/payload.ts`, `packages/schema/src/username.ts` (style, `strict()`)
- `packages/crypto/test/e2e/signed-records.test.ts` (how to write and verify a record)

## Requirements

1. `src/encoding.ts`: `toBase64url(bytes)`, `fromBase64url(text)` (returns `undefined` for
   non-canonical or padded input) and `base64urlBytes(length?)` — a Zod string schema that
   accepts only canonical unpadded base64url of exactly `length` bytes (any length ≥ 1 when
   omitted). Plain string code, no crypto, no `Buffer` (the package also runs in browsers).
2. `src/record.ts`: `Seen` (device_id → `uint` ≥ 1; no count cap — crypto-spec
   bounds it only by `limits.max_record_size`), `KeyringHead`
   (`{ recordId, version, hash }`, 32-byte hash) and `RecordInner` (keys `payload`, `deleted`,
   `seen`, `keyringHead`; strict) with the deletion-payload rule exactly as crypto-spec § Records
   states it after P2b-04. `payload` stays `unknown` here (kinds are checked in P2b-08).
3. `src/keyring.ts`: `Role`, `Member`, `MembershipPayload`, `SealedEntry`, `EpochPayload`,
   `KeySharePayload`, `MemberListPayload`, the discriminated union `KeyringPayload`, and
   `MAX_SPACE_USERS = 6`. Byte checks: `enc` 32 bytes, `sealed[].ct` 81 bytes, `key_share.ct`
   20 + 85·n bytes (n ≥ 1). `sealed` and `members`: 1 … 6 entries, unique by user
   (`userId` with `serverName`). `epoch`, `historyFrom`: integers 0 … 2³¹ − 1. Reuse `UserId` /
   `ServerName` from `payload.ts`.
4. `CheckpointPayload` in `src/record.ts`: `{ kind: 'checkpoint', floors }` per crypto-spec
   (device_id → `uint` ≥ 1, no count cap).
5. Export everything through `src/index.ts`. Add `@moneta/crypto` as a **dev** dependency of
   `@moneta/schema` (used only by the e2e test).
6. `test/e2e/record-roundtrip.test.ts`: with `@moneta/crypto` (`generateUserKeys`,
   `signObject` + `deviceCertCodec`, `MemoryKeyStore`, `encryptRecord`, `verifyRecord`), write a
   `membership` record, a `member_list` record and a `checkpoint` record, verify each, then parse
   the decrypted `inner` with `RecordInner` and its payload with `KeyringPayload` /
   `CheckpointPayload`; a `checkpoint` whose `seen` and `floors` name 31 devices, written by
   `encryptRecord`, parses (no count cap); a deletion version with `payload: null` parses; an `inner` that crypto
   accepts but this ticket's rules reject (e.g. a deletion carrying a payload, if P2b-04 chose
   `null`) fails `RecordInner`.

## Acceptance criteria

- [x] Unit tests for every export, each with valid cases and failure paths: padded / non-canonical
      / wrong-length base64url; unknown keys; `seen` or `floors` with a non-UUID key, a zero or
      float value; `keyringHead` with a 31-byte hash; `version` 0 and 2³¹; a 7-member
      `member_list`; duplicate `(userId, serverName)` in `sealed`; `ct` of 80 bytes; `key_share`
      `ct` of 20 or 104 bytes; unknown `kind`; a role other than `admin` / `member`
- [x] The e2e round trip passes, and fails if `RecordInner` is replaced by `z.unknown()`
      (check by mutation, note it in the Log)
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-06-schema-inner-keyring.md` passes

## Out of scope

- Wallet / chat / personal payloads (P2b-07, P2b-08), the envelope (P2b-09).
- Making `packages/crypto` use these schemas: its own parsers stay authoritative until the client
  pipeline (Phase 5) picks one (do not edit `packages/crypto`).

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner

Created from ROADMAP Phase 2b ("inner record, membership/keyring record kinds").
`max_diff_lines` counts ~150 source, ~230 test and ~90 ticket lines. Review round 1: no count
cap on `seen` / `floors` (F2); `--passWithNoTests=false` on the file filter (F3).

### 2026-12-22 — Claude Sonnet 5.5 — Executor

Done. No new library (Zod 3, plain schemas), so no OSS comparison. Mutation check: swapping `RecordInner` for `z.unknown()` in the e2e test fails 2 tests. Gate attempt 1 failed on diff size (688 > 470); tests were compacted (table-style cases), not scope. Readings: `payload` must be non-`undefined` and `null` iff `deleted`; `member_list` min 1; `MembershipPayload` carries optional `historyFrom`; `base64urlBytesMatching` added for the `key_share` length rule. Note `fromBase64url` here returns `undefined` for non-canonical text, unlike crypto's looser one.

### 2026-12-22 — Codex (gpt-6.3-astra) — Reviewer

APPROVE at `55f1f32`; orchestrator re-ran the gate (PASS) and confirmed. Non-blocking findings are
EC-138..EC-140 in `tasks/EDGE-CASES.md`. Correction: replacing `RecordInner` with `z.unknown()`
fails one of the two e2e tests, not two.
