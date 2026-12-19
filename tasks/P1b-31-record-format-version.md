---
id: P1b-31
title: Record format version in the envelope, bound by the signature
phase: 1b
status: in-progress
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-30]
allowed_paths:
  - docs/crypto-spec.md
  - docs/sync-protocol.md
  - docs/server.md
  - docs/client-verification.md
  - tasks/P1b-31-record-format-version.md
  - tasks/EDGE-CASES.md
allow_protected:
  - docs/crypto-spec.md
  - docs/sync-protocol.md
  - docs/server.md
  - docs/client-verification.md
verify:
  - pnpm format:check
max_diff_lines: 250
roadmap: []
claimed_by: Claude Opus 5.5
branch: task/P1b-31-record-format-version
attempts: 0
---

## Goal

Every encrypted record says, in a signed plaintext field, which crypto format wrote it, so a later
app version can change how records are encrypted or signed without breaking or silently
mis-reading records already stored (human request, 2026-12-18; EC-20). This must land before
`vectors-v2.json` freezes (P1b-20).

**Stacked on the keyring spec chain.** Cut the branch from `task/P1b-30-keyring-spec-stub-fixes`
(it edits the same docs); run the gate with `GATE_BASE=task/P1b-30-keyring-spec-stub-fixes`.

## Context

- `AGENTS.md` — INVARIANTS #1, #4, #5, #8, #27
- `docs/crypto-spec.md` § Records, § Envelope, § Encodings (stored blobs already lead with a format
  byte `0x02`), § Signed objects, § Test vectors
- `docs/client-verification.md` § Record pipeline, warning catalogue
- `docs/sync-protocol.md` § Push, `docs/server.md` (records table)

## Requirements

1. **Decision (Planner, 2026-12-18): option B.** Add a plaintext envelope field `format` (`uint`,
   `1` for the format this spec defines; server column `format smallint not null`) to `records` and
   `record_stubs`, and bind it by the signature, not the AAD:
   `signed = lp("moneta:record:v2", format, AAD, nonce, SHA-256(ciphertext))`. The AAD list of
   INVARIANT #4 is unchanged. A server that rewrites `format` breaks the signature (W3).
   Option A (put `format` inside the AAD) needs the human to amend INVARIANT #4; recorded under
   Open questions, not chosen.
2. `format` selects everything below the signature: AEAD, padding, `inner` layout and the
   key-class trial order. `schema_version` keeps its meaning (payload schema). Say which one to
   bump for which change.
3. A reader verifies the signature first; a record with a verified signature and a `format` it
   does not know is **not** an error and **not** dropped: it counts for integrity accounting
   (`dev_seq`, `prev_hash`, version chain), never reaches a derived table, never stalls sync, and
   shows a new badge (next free W code) "written by a newer app version; update to read it". After
   an upgrade the client re-processes it from `records_enc`.
4. A writer writes only the newest `format` it supports; a record's next version may use a newer
   `format`. Never down-grade a record's `format` across versions (rollback guard, a W3 reason).
5. List every other versioned object in one table (stored blobs `0x02`, signing labels `…:v2`,
   HPKE `info`, pickle, DPoP) with how it is versioned, so nothing encrypted is left without a
   version marker.
6. Add `format` to the test-vector list in § Test vectors. Do not change any existing label, KDF
   label or AAD field.
7. Add the hostile row: "Server changes a record's `format`" → W3.
8. Code follow-up: the Planner opens a code ticket for `packages/crypto/src/v2/records.ts` once this
   is approved (P1b-20 waits for both).

## Acceptance criteria

- [ ] Requirements 1–7 written normatively and consistent across the four docs
- [ ] The Log walks: old client reads a `format = 2` record (badge, no data loss, sync continues);
      server flips `format` (W3); a record re-written at a newer `format`
- [ ] No existing label, AAD field or vector changed
- [ ] `GATE_BASE=task/P1b-30-keyring-spec-stub-fixes scripts/ai/gate.sh tasks/P1b-31-record-format-version.md` passes

## Out of scope

Code under `packages/`; AGENTS.md; the keyring rules (P1b-27 … P1b-30).

## Open questions

- (for the human, non-blocking) Option A — `format` also inside the AAD — gives a second binding
  but needs INVARIANT #4 amended. Option B (chosen) is enough because the signature covers the AAD
  and `format` and is checked before decryption.

## Log

### 2026-12-18 — Claude Opus 5.5 — Planner

Created on the human's request for a version mechanism in encrypted payloads. Option B chosen
because it needs no INVARIANT change and a reader checks the signature before it decrypts.
