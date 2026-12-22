---
id: P1b-35
title: Ephemeral event seal/open and its vector
phase: 1b
status: review
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-34]
allowed_paths:
  - packages/crypto/src/v2/ephemeral.ts
  - packages/crypto/src/v2/index.ts
  - packages/crypto/test/v2/ephemeral.test.ts
  - packages/crypto/scripts/*
  - packages/crypto/test/vectors-v2.json
  - tasks/P1b-35-ephemeral-aead-vector.md
  - tasks/EDGE-CASES.md
  - ROADMAP.md
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/ephemeral.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/ephemeral.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/vectors-v2.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 300
roadmap:
  - `vectors-v2.json`
claimed_by: Claude Opus 5.5
branch: task/P1b-35-ephemeral-aead-vector
attempts: 0
---

## Goal

`packages/crypto` seals and opens ephemeral events exactly as `docs/crypto-spec.md` § Ephemeral
events says (after P1b-34: padded plaintext), and `vectors-v2.json` freezes those bytes before the
end of Phase 1b, so every § Encodings object has a vector (`crypto-spec.md:759`).

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always), especially #2, #8, #21
- `docs/crypto-spec.md` § Ephemeral events, § Primitives (`lp`, `uint`, `pad`), § Encodings,
  § Test vectors
- `docs/spaces.md` § Presence, typing and composing (EK vs HK choice belongs to the caller)
- `packages/crypto/src/v2/files.ts` (pattern: AAD builder + thin wrapper over `aead.ts`)
- `packages/crypto/scripts/vectors-v2.ts`, `packages/crypto/test/v2/vectors-v2.test.ts`
- `tasks/P1b-20-vectors-v2.md` Log (how the generator injects randomness)

## Requirements

1. `src/v2/ephemeral.ts`: `sealEphemeral(key, { spaceId, epoch, fromDeviceId }, plaintext)` →
   `{ nonce, ciphertext }` and `openEphemeral(key, ctx, { nonce, ciphertext })` → bytes.
   AAD = `lp("moneta:ephemeral:v2", space_id, uint(epoch), from_device_id)`; plaintext padded with
   `pad(…, 256)` and unpadded on open. The function takes bytes and an explicit epoch and key: it
   owns no event schema, no epoch choice and no EK/HK choice. Export through the v2 barrel
   `packages/crypto/src/v2/index.ts` (do not edit `src/index.ts`).
2. Unit tests: round trip; open fails on a different `fromDeviceId` (server restamp), a different
   `spaceId`, `epoch`, key or label, and on a tampered ciphertext or bad padding.
3. Vector: add an `ephemeral` entry as the **last property of the object literal returned by
   `buildVectorsV2()`**, after `deviceLink(alice)` — object literals evaluate in source order, and
   `deviceLink` draws 24-byte nonces inside the literal (`scripts/vectors-v2.ts:304`); the injected
   randomness is index-based per length (`scripts/vectors-v2.ts:53-61`), so anything earlier shifts
   existing nonces. Seal once under `t5.ek` and once under `t5.hk` (no extra key draw). Every
   existing key in `vectors-v2.json` must stay byte-identical — check it with a structured diff
   against `develop` and state it in the Log. `writeVectorsV2` refuses to overwrite (`'wx'`):
   delete the file, regenerate, diff. Do not edit the existing `vectors-v2.test.ts` (its
   whole-object `toEqual` picks up the new entry).
4. In the new `test/v2/ephemeral.test.ts`, read `vectors-v2.json` and assert the `ephemeral`
   entry: the label `moneta:ephemeral:v2` in its AAD, both seals reproduce and open, and the padded
   plaintext length is a multiple of 256.
5. Tick ROADMAP `vectors-v2.json` only if every object in § Encodings now has a vector; otherwise
   leave it and say which one is missing.

## Acceptance criteria

- [x] `sealEphemeral` / `openEphemeral` match the spec formula byte for byte (vector test)
- [x] Every pre-existing vector is byte-identical (structured diff noted in the Log)
- [x] Failure-path unit tests listed in Requirement 2; each fails when the code it covers is broken
- [x] `scripts/ai/gate.sh tasks/P1b-35-ephemeral-aead-vector.md` passes

## Out of scope

- Wire/realtime code, the event JSON Zod schema, presence, replay protection, Phase 7 UI.

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner (autonomous decision)

Created from the P1b-20 round-2 open question; decision recorded in `tasks/QUESTIONS.md`
§ Decided without the human ("Ephemeral-event vector — 2026-12-22").

### 2026-12-22 — Claude Opus 5.5 — Executor

`src/v2/ephemeral.ts`: `ephemeralAad`, `sealEphemeral`, `openEphemeral`, `EphemeralError` (`malformed` /
`bad_ciphertext` / `bad_padding`), exported via the v2 barrel. Generator: `ephemeral` is the last property of
`build()`'s literal (nothing after `deviceLink` draws); a `composing`/`create` event under `t5.ek` and an
`edit` of `v1.recordId` under `t5.hk`; the entry records `ek`, `hk`, AAD, plain, padded, nonce, ciphertext.

- Structured diff vs `develop`: all 25 pre-existing top-level keys `JSON.stringify`-identical; only `ephemeral`
  added (the text diff is additive too).
- Spec readings: `epoch` encoded as `uint` (§ Encodings, "ephemeral events use … `epoch` as `uint`"); ids
  must be canonical lowercase UUIDs, as in `fileKeyAad`; bad padding inside a valid AEAD gets its own code.
- Mutations, each reverted, each failing a test: label, field order, epoch as text, space/device dropped
  from AAD, no pad, no unpad, unmapped AEAD / padding errors, no UUID / epoch / key / nonce checks.
- ROADMAP `vectors-v2.json` ticked: with `ephemeral`, every § Encodings object has a vector (P1b-20 Log
  listed it as the only gap). Gate: pass on the first run.
