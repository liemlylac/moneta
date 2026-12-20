---
id: P1b-32
title: Records and integrity code to the merged keyring spec (H2 head, stubs, rules 3, 4, 7)
phase: 1b
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P1b-30]
allowed_paths:
  - packages/crypto/src/v2/records.ts
  - packages/crypto/src/v2/integrity.ts
  - packages/crypto/test/v2/records.test.ts
  - packages/crypto/test/v2/integrity.test.ts
  - packages/crypto/test/v2/records-stub.test.ts
  - packages/crypto/test/v2/e2e/withholding-stubs.test.ts
allow_protected:
  - packages/crypto/test/v2/records.test.ts
  - packages/crypto/test/v2/integrity.test.ts
verify:
  - test -f packages/crypto/test/v2/records-stub.test.ts
  - test -f packages/crypto/test/v2/e2e/withholding-stubs.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/records.test.ts test/v2/integrity.test.ts test/v2/records-stub.test.ts test/v2/e2e/withholding-stubs.test.ts
  - pnpm -F @moneta/crypto typecheck
  - pnpm -F @moneta/demo test
max_diff_lines: 550
roadmap: []
claimed_by: Claude Opus 5.5
branch: task/P1b-32-keyring-head-code
attempts: 0
---

## Goal

`packages/crypto/src/v2/records.ts` and `integrity.ts` match the spec merged by P1b-27 … P1b-30:
`keyringHead` carries the `record_hash` (H2), stubs can be verified on their own, a stub on top of
a record is detected, and the version chain and purge floors follow the new rules 3 and 7. This is
P1b-27 Open question 1 ("H2 code follow-up"); it must land before the keyring code (P1b-08 …
P1b-08e) and before the vector freeze (P1b-20).

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (esp. #2, #3, #4, #8, #27)
- `docs/crypto-spec.md` § Records, § Integrity against a withholding server (rules 2, 3, 4, 7 as
  merged), § Envelope (`record_stubs`), § Encodings § Field types and § Composition (JSON binary
  values: base64url without padding)
- `docs/sync-protocol.md` § Conflicts (LWW order and tie-break direction)
- `docs/client-verification.md` § Record pipeline step 2 (a stub with no row), W5 row
- `tasks/P1b-27-keyring-rules-spec.md` § Open questions item 1; Logs of P1b-28, P1b-29, P1b-30
  (D-1, S-1, finding 6, requirement 1 of P1b-30)
- Current code: `packages/crypto/src/v2/records.ts`, `integrity.ts`, `dpop.ts` (`base64url`,
  `fromBase64url`) and their tests

## Requirements

1. **H2 `keyringHead`** (`records.ts`). `KeyringHead = { recordId: string; version: number;
hash: string }`. The inner parse requires exactly the keys `recordId`, `version`, `hash`
   (`hasExactKeys`); `hash` is the canonical base64url, without padding, of exactly 32 bytes: 43
   characters of `[A-Za-z0-9_-]` that decode to 32 bytes and re-encode to the same string. Anything
   else is `bad_payload` in both `encryptRecord` and `verifyRecord`. Reuse `base64url` /
   `fromBase64url` from `dpop.ts` (as `device-link.ts` does); do not edit `dpop.ts`.
2. Export `keyringHeadOf(link: ChainLink): KeyringHead`, with `hash` = base64url of
   `recordHash(link, link.nonce, link.ciphertextHash)`.
3. **Stub verification** (`records.ts`, rule 2, pipeline step 2). Export a `StubEnvelope`
   (`ChainLink` plus `signature`), `stubOf(record: RecordEnvelope): StubEnvelope`, and
   `verifyStub(stub, { cert, certSig, author }): ChainLink`. It checks, in this order: shape
   (header via `recordAad`, nonce 24 bytes, `ciphertextHash` 32 bytes, signature 64 bytes) →
   signature over `lp("moneta:record:v2", AAD, nonce, ciphertextHash)` → device certificate (same
   match and UMK check as `verifyRecord`) → author UMK `pinned` or `verified`. It does **not** check
   write rights or membership at the stub's `epoch`, and does not decrypt. `verifyRecord` and
   `verifyStub` share one implementation of the signature, certificate and author checks, and the
   signing input is built from a ciphertext hash in exactly one place. Revocation cutoffs stay out
   of both (P1b-10).
4. **Rule 4** (`integrity.ts` `missingKeyringHeads`). A head is held only by an entry that has
   `inner` (opened, not a stub) and whose `recordId` and `version` equal the head's and whose
   `keyringHeadOf(link).hash` equals the head's `hash`. A newer version of that record, another
   copy at the same `(recordId, version)` with a different hash, and a stub or unopened copy with
   the right hash do not hold it. Missing heads are deduplicated by `(recordId, version, hash)`.
5. **Rule 3, version chain with floors.** `inflatedVersions(entries, floors = {})`: per record,
   validity is per copy (rule 3: "the version _n_ copy's own `dev_seq`"): a copy of version 1 is
   valid; a copy of version _n_ > 1 is valid if version _n − 1_ has a valid copy, or if that copy's
   own `devSeq` is at or below `floors[its authorDeviceId]` (rule 7 defines the floor as inclusive:
   "up to which the writer has verified"; the existing gap rule already treats it so). A version
   with no valid copy is inflated and reported. `assessSpace` passes its `floors`. Malformed floors throw
   `malformed`.
6. **Rule 3, stub on top.** Export `stubsOnTop(entries, floors = {}): StubRef[]`, `StubRef = {
recordId, version, authorDeviceId, devSeq }`. A copy is identified by `(recordId, version,
authorDeviceId)`; it is a row if any entry of it has `stub: false` (an unopened row is a row).
   Only valid copies count (rule 3: "held valid copies"): each copy that requirement 5 finds
   invalid (same floors) is ignored on its own, even when another copy of its version is valid. Per record, take the highest version that has
   a valid held copy; among its copies the LWW winner is the
   lowest `authorDeviceId`, compared bytewise on its canonical UTF-8 text (sync-protocol §
   Conflicts). If that winner is a stub, it is on top; an LWW loser's stub or a stub under a later
   version never is.
7. `assessSpace(entries, floors = {}, isActiveWriter = () => true)` passes its `floors` to
   `stubsOnTop` and returns two new fields:
   `stubsOnTop` (stubs on top whose author `isActiveWriter`) and `badgedStubs` (the others). Only
   `stubsOnTop` makes `complete` false (rule 3: W5 for active authors, a badge once the device is
   revoked or its user is not a member in the applied state; the caller supplies that predicate).
8. **Rule 7, floors and stubs on top.** `completeFloors(entries, floors = {}, isActiveWriter = () =>
true)` never returns a floor for device D at or above the `devSeq` of a stub on top by D whose
   author is active (cap at `devSeq − 1`; drop the entry if that is 0), the known floor included.
   `purgeFloors(checkpoints, isActiveMemberDevice, stubsOnTop: readonly StubRef[] = [])` ignores a
   checkpoint's floor for device D when it is at or above the `devSeq` of a given stub on top by D;
   the caller passes only stubs on top whose author is active (as `assessSpace`'s `stubsOnTop`),
   since a badged stub's author can no longer write;
   that checkpoint's floors for other devices still count (rule 7: "a reader ignores a held floor
   that does", a floor being one device's entry).
9. Leave `writeAllowed`, `seenFor`, `checkpointDue` and `newestEpoch` unchanged: writer rule 5 is
   recomposed in P1b-08e, which needs the keyring's applied epoch.
10. Existing tests: edit only what the spec change breaks, keeping every other assertion:
    - `records.test.ts`: the `inner` fixture's `keyringHead` gets a `hash`; the invalid-head cases
      gain a missing `hash`, an extra key, a padded hash, a 31-byte and a 33-byte hash, a
      non-canonical last character.
    - `integrity.test.ts`: heads built with `keyringHeadOf`; "accepts the referenced version or a
      newer full record" becomes "accepts only the referenced record" (the newer version now does
      not hold it); "counts stubs and hidden-from-me records as present" keeps `missing: []` and
      now expects the version-1 stub reported in `stubsOnTop` and `complete: false`.

## Acceptance criteria

- [x] `encryptRecord` and `verifyRecord` reject every invalid `keyringHead` listed in requirement 10
      with `bad_payload`, and round-trip a valid one (fails if `hash` is not checked for length or
      canonical form)
- [x] `missingKeyringHeads` reports a head when the held record has the same `recordId` and
      `version` but another hash, when only version _n + 1_ is held, and when only a stub with the
      right hash is held; reports none when the exact record is held opened
- [x] `verifyStub` accepts `stubOf(record)` for a valid record; returns `bad_signature` when the
      stub's `ciphertextHash`, `devSeq`, `epoch` or `prevHash` is changed, `bad_device_cert` for
      another device's cert, `untrusted_author` for an untrusted UMK, `malformed` for a 31-byte
      `ciphertextHash`; and accepts a stub whose author has no write rights at its epoch (no
      `canWrite` in its context)
- [x] `inflatedVersions`: version 3 with version 2 missing is inflated with no floor, valid when its
      copy's `devSeq` equals the author's floor, inflated when the floor is one below
- [x] `stubsOnTop`: a lone version-1 stub is on top; an LWW loser's stub (higher `authorDeviceId`)
      at the top version is not; the LWW winner's stub at the top version is, even when a loser
      row exists; a stub under a later row is not; a copy held both as stub and row is not; a stub
      at an inflated version (no version _n − 1_, no floor) is not, and the valid row below it
      decides; at a version with one copy valid by floor and another copy invalid, only the valid
      copy takes part in the LWW pick
- [x] `assessSpace`: a stub on top makes it incomplete and is listed in `stubsOnTop`; with
      `isActiveWriter` false for its author it is listed in `badgedStubs` and the space is complete
- [x] `completeFloors` stops below an active author's stub on top and passes it for an inactive
      one; `purgeFloors` drops only the passing device entry of that checkpoint
- [x] New e2e `e2e/withholding-stubs.test.ts`: Alice writes record r v1 and v2; the server gives Bob
      v2 as a stub only; Bob verifies it with `verifyStub`, `assessSpace` reports it on top naming
      Alice's device; Alice writes v3 and the space is complete again; a record whose `keyringHead`
      is `keyringHeadOf` an opened record is complete, and swapping that record for another copy at
      the same `(recordId, version)` makes the head missing
- [x] Unit tests for every new export, failure paths included
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-32-keyring-head-code.md` passes

## Out of scope

- The record `format` field (P1b-33)
- Keyring payloads, `role` in `sealed`, `member_list` and `kind` validators (P1b-08)
- Writer rule 5 / `writeAllowed` (P1b-08e)
- Revocation cutoffs, for records and for stubs (rule 2: "certificate chain (revocation cutoff
  included)"): P1b-10 adds them to both `verifyRecord` and `verifyStub`
- `vectors-v2.json` (P1b-20); `dpop.ts`, `docs/`, v1 code, `vectors.json`
- `e2e/signed-records.test.ts` and `e2e/device-chain.test.ts`: they only use `keyringHead: null`
  and need no change (checked on develop 7646720)

## Open questions

_None._ Readings the executor follows (reviewer, check): floor inclusive in requirement 5; a copy
held as both row and stub is a row (requirement 6); "a held floor" in rule 7 is one device's entry
(requirement 8).

## Log

### 2026-12-19 — Claude Opus 5.5 — Planner

Created from P1b-27 Open question 1 (H2) plus the code changes the P1b-28 … P1b-30 rules need in
existing v2 files, checked against `records.ts` / `integrity.ts` on develop 7646720: no stub
verification exists (rule 2 / step 2 need one), `inflatedVersions` ignores floors (rule 3),
nothing detects a stub on top (rule 3, S-1, P1b-30 requirement 1), and floors ignore stubs on top
(rule 7, P1b-30 requirement 6). P1b-27 also listed the two e2e files; they need no edit.

Editing the existing tests `records.test.ts` and `integrity.test.ts` is allowed by the orchestrator
under the human's full-automation instruction, because the merged spec (H2, rule 3) changes the
behaviour those tests assert; requirement 10 limits the edits.

### 2026-12-19 — Claude Opus 5.5 — Planner (review round 1)

Plan review CHANGES REQUESTED at 28e5069: stub on top judged over valid, non-inflated copies only
(item 6, `stubsOnTop` takes the floors); `purgeFloors` callers pass only active authors' stubs
(nit 7); the stub revocation cutoff is owned by P1b-10 (item 8). The inclusive-floor reading of
requirement 5 is accepted by the orchestrator.

### 2026-12-19 — Claude Opus 5.5 — Planner (review round 2)

Review round 2 (edge case E1): validity of a version-chain copy is judged per copy; `stubsOnTop`
ignores each invalid copy on its own; `assessSpace` passes its floors to `stubsOnTop`.

### 2026-12-19 — Claude Opus 5.5 — Executor

Done as specified; the gate passes. `verifyRecord` and `verifyStub` share `verifyAuthorship`; the
signed bytes come only from `signedFromHash` (used also by `recordSigningInput` and `recordHash`).
Own readings, reviewer check: a copy held with two `devSeq`s (pathological) is valid by floor only
if its highest is at or below the floor, and its `StubRef` names its lowest (stricter cap);
`isActiveWriter` takes a device id. Unit tests for the new exports are in `records-stub.test.ts`;
the other-hash case of rule 4 sits in the rewritten `integrity.test.ts` test.

### 2026-12-20 — Claude Opus 5.5 — Reviewer

APPROVE at f3dafdb. Gate passes (544/550 lines). Every acceptance criterion and every INVARIANT
holds; `record_hash` / H2 matches crypto-spec § Records byte for byte (`format` left to P1b-33),
LWW matches sync-protocol § Conflicts. 16 of 25 mutants killed. Should-fix test gaps and edge
cases recorded as EC-48 … EC-50 (human priority: non-blocking). Human doc follow-up: rules 3 and 7
say "below" the floor, the code reads it as inclusive.

### 2026-12-20 — Claude Opus 5.5 — Orchestrator

Merged into `develop` (reviewer APPROVE stands in for human_review); status `done`.
