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
  - tasks/QUESTIONS.md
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

- [x] Requirements 1–7 written normatively and consistent across the four docs
- [x] The Log walks: old client reads a `format = 2` record (badge, no data loss, sync continues);
      server flips `format` (W3); a record re-written at a newer `format`
- [x] No existing label, AAD field or vector changed
- [x] `GATE_BASE=task/P1b-30-keyring-spec-stub-fixes scripts/ai/gate.sh tasks/P1b-31-record-format-version.md` passes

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

### 2026-12-19 — Claude Opus 5.5 — Executor

Branch `task/P1b-31-record-format-version`, cut from `develop`: P1b-30 is merged there, so the
gate ran with `GATE_BASE=develop` (the acceptance box names the P1b-30 branch; same content).
Attempt 1 failed only because `node_modules` was missing in the worktree; after `pnpm install`
the gate passed (diff 143 / 250).

Done (option B, as decided): `format` (`uint`, `1`) in `signed` between the label and the AAD;
`format smallint not null` in `records`, `record_stubs`, the stub tuple, pull JSON and
`records_enc`; new crypto-spec § Record format (bump table, readers, writers, server); new state
`newer_format`, warning W23, pipeline step 5 and `format_downgrade` in step 4; hostile rows
"server changes `format`" → W3 and "newer version at a lower `format`" → W3; versioned-objects
table in § Composition; `format` cases in § Test vectors. No label, KDF label, AAD field or vector
changed.

Readings I made (reviewer, please check):

1. A change to the signed input, the AAD fields or the signature algorithm cannot be a `format`
   (an old reader must check the signature before it reads `format`); it needs a new label
   `moneta:record:v3`, so old readers see W3. Logged as EC-36.
2. A `newer_format` record at an epoch above the applied one may hide a `remove`, so it blocks
   writing (W23) and holds transition decisions into that epoch — otherwise an old client could keep
   writing under a key the removed member holds.
3. While a record's LWW winner is `newer_format`, the old derived row is marked stale (W23 badge,
   balances unconfirmed) rather than shown as current.
4. The server must read `epoch` records, so it refuses a transition with an unknown `format` with a
   retryable error and no stub (W12 at the author until it upgrades; EC-38). Other records'
   `format` is stored as given, never refused.
5. `encFile` gets no new byte: its version is named by the referencing record's payload (inside a
   signed, `format`-tagged record). Ephemeral events keep only their AAD label (EC-37).
6. Downgrade guard: a higher version at a lower `format` than any held version (row or stub) of
   the record is `invalid`; a client never writes a new version of a record it holds as
   `newer_format`.

Walk-throughs:

- **Old client reads a `format = 2` record.** Signature over `lp(label, 2, AAD, …)` verifies,
  cert and membership pass, ordering passes; step 5 sees `format` 2 > 1 → `newer_format` in
  `records_enc`, not decrypted. `dev_seq` / `prev_hash` / version chain count it, so no W5;
  `last_seq` advances; W23 badge "update to read it". If its epoch is above the applied one, W23
  also blocks writes. After the upgrade the client re-runs it from `records_enc`, no re-pull, and
  it reaches the derived tables. Nothing is dropped.
- **Server flips `format`.** `signed` (and `record_hash`) include `format`, so the signature fails
  at step 3 → `invalid` (`bad_signature`), W3; the held row stays. A flipped stub fails its signature the same way (W3).
- **Record re-written at a newer `format`.** Device on format 2 writes version n+1 of a record
  whose version n is format 1: allowed (never down). Readers on format 2 apply it; readers on
  format 1 hold it as `newer_format`, mark the old row stale (W23) and never write version n+2.
  A version n+2 at format 1 after that would be `format_downgrade` (W3).

### 2026-12-19 — Claude Opus 5.5 — Planner (autonomous decision)

Review round 1 (CHANGES REQUESTED at 6f3dd4a) finding 1 showed Requirement 4's cross-record
`format_downgrade` guard rejects an honest offline edit from an older app after a concurrent
newer-app edit (premises checked: sync-protocol.md:86-88, 138-141; client-verification.md:64-69;
crypto-spec.md:216-218, 426-430). Three agents (Analyst A: per-device guard; Analyst B: drop it;
Judge) ran per docs/ai-workflow.md § Autonomous decisions. **Decision: B, drop the guard.**
Requirement 4 now reads: a writer writes every record at the newest `format` it supports; versions
of one record may carry different `format`s; readers order versions only by `(version,
author_device_id)`, never by `format`; a client never writes a new version of a record whose LWW
winner (row or stub) is `newer_format`. No INVARIANT or vector is affected (`vectors-v2.json` does
not exist yet); `format` stays signed, so a later guard needs no data migration. A was rejected:
it still loses edits after an app rollback on one device and adds rules without protecting
against the server or a member.

Executor, next round: apply B (crypto-spec.md:426-430 Writers bullet; client-verification.md:68-69
→ "`format` plays no part in ordering"; delete the hostile row "Newer version at a lower `format`";
crypto-spec.md:872 vector → "a record whose next version has a lower `format` (accepted, ordered by
LWW)"; fix the Log walk-through that mentions `format_downgrade`); then review findings 2-6 in
`.git/moneta-ai-reviews/P1b-31.md`; add to EDGE-CASES: the reviewer's three edge cases and a
minimum-`format` floor (retiring a weak `format`; a rolled-back app may keep writing an older
`format`).
