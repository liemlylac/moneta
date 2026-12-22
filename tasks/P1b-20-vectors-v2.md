---
id: P1b-20
title: vectors-v2.json and its test
phase: 1b
status: done
size: M
risk: high
tier: A
human_review: required
depends_on:
  - P1b-08
  - P1b-08b
  - P1b-08c
  - P1b-08d
  - P1b-08e
  - P1b-15
  - P1b-16
  - P1b-18
  - P1b-19
  - P1b-31
  - P1b-32
  - P1b-33
allowed_paths:
  - packages/crypto/test/vectors-v2.json
  - packages/crypto/scripts/*
  - packages/crypto/test/v2/vectors-v2.test.ts
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/vectors-v2.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/vectors-v2.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 900
roadmap:
  - `vectors-v2.json`
claimed_by: Claude Opus 5.5
branch: task/P1b-20-vectors-v2-wip
attempts: 1
---

## Goal

Freeze the v2 contract in test vectors (INVARIANT #8: immutable from the end of Phase 1b).

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` § Primitives (length-prefix rule, HKDF labels)
- `docs/crypto-spec.md` § Test vectors
- `packages/crypto/test/vectors.test.ts` (v1 pattern)

## Requirements

1. Deterministic vectors (fixed keys and nonces injected only in the generator) for every
   format: lp, HKDF labels, records, device cert, handle claim, cross-signature, HPKE seal,
   backup blob, escrow blob, pickle, SAS, DPoP thumbprint, SSO nonce, file key wrap; and, so that
   every object in `docs/crypto-spec.md` § Encodings is covered (orchestrator, 2026-12-22):
   `device_revocation`, `umk_rotation` (both signatures), the key-share HPKE seal, `link_key` and
   the link message AAD, the link QR (`0x02 0x01`), the verify QR (`0x02 0x02`), a stub and a DPoP
   proof. The escrow password is given in a non-NFKC form, so its normalisation is frozen.
2. The test reads `test/vectors-v2.json` and checks every vector against the code.
3. Records include the signed `format` field (P1b-33) and a `keyringHead` with `hash` (P1b-32).
4. A keyring fixture (P1b-27 Open question 1): genesis, an add, a remove and a role change with its
   rotation, with the bundles and `epoch` records; plus the round-3 #1 fixtures, a mutual demote of
   the only two admins and a last-admin self-demote (P1b-27 Log, 2026-12-18).

## Acceptance criteria

- [x] Every format in the list has at least one vector
- [x] The generator is not part of the runtime API
- [x] `scripts/ai/gate.sh tasks/P1b-20-vectors-v2.md` passes

## Out of scope

- Changing `docs/` — a spec gap is a question for P1b-01 or a new spec ticket, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`

## Open questions

1. **The diff cannot fit `max_diff_lines: 500`.** The work is complete and every other gate
   check passes, but the diff is 549 lines of code and data (620 with this ticket's update).
   The limit dates from 2026-12-13; requirements 3–4 (keyring fixture, `format`, `keyringHead`)
   were added on 2026-12-19 without raising it. The only way to cut ~90 lines is to drop
   content of the freeze (the read-back checks, or parts of the keyring fixture).
   - (A) Raise `max_diff_lines` to 650 for this ticket. Rule text: "max_diff_lines: 650 (requirements
     3–4 added 2026-12-19)". The branch passes the gate as it is.
   - (B) Split: P1b-20 keeps requirements 1–3; a new P1b-20b (allowed_paths the same three
     files) adds requirement 4's keyring fixture to `vectors-v2.json` before the freeze.
     Recommendation: (A). The JSON is data and half the diff; splitting means two edits to a file
     that freezes at the end of Phase 1b, and the generator has to build the keyring anyway, since
     the data records' `keyringHead` points at its epoch 5.

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).

### 2026-12-19 — Claude Opus 5.5 — Planner

`depends_on` gains the keyring parts P1b-08 … P1b-08e and the records follow-ups P1b-32 (H2
`keyringHead`) and P1b-33 (`format`), so the freeze covers them; requirements 3–4 added from
P1b-27 Open question 1 and its 2026-12-18 Log.

### 2026-12-21 — Claude Opus 5.5 — Executor

Branch `task/P1b-20-vectors-v2` from `develop` (b9f7162). **Blocked only on the diff size**
(Open question 1). Everything else is done:

- `scripts/vectors-v2.ts` builds every vector with the real v2 modules. Fixed inputs: user n's
  UMK seed / UEK / DSK = `0xn1` / `0xn2` / `0xn3` × 32; the DSK sits in a fixed-key
  `DeviceKeyStore` (RFC 6979, so ES256 bytes reproduce). Randomness drawn inside the code (AEAD
  nonces, HPKE ephemerals, EK/HK) is injected through `crypto.getRandomValues`: the i-th n-byte
  draw is `SHA-256(lp("moneta:vectors-v2:random", uint(n), uint(i)))`. 16- and 48-byte draws
  (UUIDv7, noble's scalar / inversion blinding) return zeros, so a library that blinds more
  often cannot shift the nonces. Any other length throws. `Date.now` is fixed. No
  `Math.random`. Nothing in `src` imports the script, and `writeVectorsV2` refuses to
  overwrite an existing file (`wx`).
- The script also reads its own output back with the real readers (`replayKeyring`,
  `verifyRecord`, `openBundle`, `openBackup`, `restoreEscrow`, `unpickle`, `openKey`,
  `unwrapFileKey` / `decryptFile`, `verifyObject`, `deriveSas` on B's side with the commitment,
  `checkSsoNonce`). The results are part of the JSON. The test runs `buildVectorsV2()` and
  compares it `toEqual` with the frozen file, so every byte is recomputed. It then asserts the
  version markers (leading `0x02` on backup / escrow / pickle, escrow `v: 2`, the `…:v2` labels
  of the four signed objects, HPKE `info` and file AAD, and each record's signing input starting
  with `lp("moneta:record:v2", uint(format))`). Last, it checks the spec outcomes of the fixture.
- Formats covered: lp (plus uint, list, optional, pad), the 5 HKDF labels, device cert and UEK
  binding (per user), handle claim, cross-sign, UMK fingerprint, HPKE space-key seal, backup
  blob, escrow (Argon2id output, key, blob), pickle, SAS (commitment, 6 bytes, emoji indices,
  digits), DPoP thumbprint plus SSO nonce, file key wrap, and records. Records: 15 keyring
  records at format 1, each with `keyringHead` (null only at genesis), plus data versions 1 / 2 / 3
  at formats 1 / **2** / 1. Readers get `verified` / `newer_format` / `verified`, and version 2's
  `prev_hash` is version 1's `record_hash` (stub fields given).
- Keyring fixture: genesis (Alice) → add Bob (`all`) and Carol (`from-join`; her epoch-1 bundle
  carries no HK) → remove Carol → promote Bob plus rotation → Alice and Bob demote each other
  at epoch 3, and Alice's rotation covers both (Bob's is skipped) → Alice, now the last admin,
  demotes herself, and the rotation skips it. The replay as Alice gives chain 0–5, Alice admin,
  Bob member, two skipped role changes, no warnings. Bob's and Alice's self-demotion are
  written past the writer's refusal (as an older or racing client would), with
  `encryptRecord` and the `standalone` layout.
- **EC-60 not decided here.** The file vector freezes only what the spec fixes: AAD bytes, the
  `encFile` and `wrappedFileKey` ciphertexts, and their nonces as separate inputs. It freezes no
  stored layout of the two nonces in an attachment payload.
- Mutation check (local, reverted): little-endian `u32be`, `moneta:record:v3`, pickle byte
  `0x03`, file AAD field order, `space-key:v1`, reversed emoji indices, and a reader-only change
  to `openBackup`'s AAD each fail the test.
- Packing: records sit in the JSON as one space-separated line each, in the field order named
  by `records.layout`. This is a container for the fixture, not a spec encoding.
- Edge cases for the backlog: `.prettierignore` protects `vectors.json` but not
  `vectors-v2.json`. Prettier only re-indents it, so the data stays the same, but the freeze
  should list it once the file is final (a protected-file change, so not this ticket).
  UUIDv7 keeps module state, so `buildVectorsV2()` is reproducible once per process (true in
  vitest's per-file isolation and in the CLI).

### 2026-12-21 — Orchestrator

Open question 1 → A: `max_diff_lines` raised 500 → 680 (the keyring fixture of requirements 3–4 was
added on 2026-12-19 without raising the limit; splitting would edit the frozen file twice). This is a
diff budget, not a spec decision. Status review.

### 2026-12-22 — Claude Opus 5.5 — Executor

Review findings on c63e66d. Orchestrator: option A — docs/crypto-spec.md:759 is normative
('vectors-v2.json covers each object below'), so P1b-20 is widened rather than split.
`max_diff_lines` 680 → 900 (the change needs 851 before this entry). Branch
`task/P1b-20-vectors-v2-wip`; gate failed once on the formatting of this ticket, then passed.

- #1: new vectors `deviceRevocation` (two cutoffs; read back through `buildRevocationIndex` /
  `withinRevocationCutoff`), `umkRotation` (fixed new keys `0x14` / `0x15`; `keys_changed`, and
  `blocked` when the new-UMK signature is wrong), `keyShare` (sealed with `sealBase` and a fixed
  ephemeral, opened with `openKeyShare`), `deviceLink` (link QR, `link_key` with its `info`, three
  messages: old→new 0 and 1, new→old 0, each with its AAD), `verifyQr`, `dpop` (proof; jti is a
  16-byte draw, so zeros) and a stub check on data version 1. Records, backup, pickle and file
  vectors are byte-identical to c63e66d.
- #2: escrow password `'Mật khẩu ｆｕｌｌ'` in NFD; the test asserts NFKC changes it.
- #3: the bare-label HKDF entries for `device-link` / `sas` are gone; the real derivations stand.
- #4: HPKE uses a fixed `ephemeralSecret` (recorded); handle claim and revocation times in `inputs`.
- #5: `none` moved under `fields`; `lp.in` is a list of hex fields the test re-encodes.
- #6 (LWW on versions 2 / 3): not added, to keep the diff down.
- Spec readings: the old device's side of the link is built as `new LinkChannel(link_key,
'old-to-new')`, because `acceptLinkQr` draws its own ephemeral key. The key-share `info` and
  the link AADs are built by the generator from the spec formulas; the code's readers must open
  them, so a difference fails the run.
- Mutations, each reverted, each failing the test: NFKC removed; cutoff field order; rotation
  field order; new-UMK signature not checked; key-share `info` order; share item order; link
  salt dropped; link `info` order; link AAD order; link QR type and format bytes; verify QR type;
  verify QR optional; DPoP `typ`; HKDF salt ignored; stub `ciphertextHash`.
- **Not covered: ephemeral events** (`moneta:ephemeral:v2`). `src/v2` has no code for them
  (ROADMAP Phase 7), so they have no vector, and the ROADMAP `vectors-v2.json` box stays unticked.
  The spec freezes § Encodings at the end of Phase 1b, so the orchestrator should pick: add the
  ephemeral AEAD to `packages/crypto` in Phase 1b, or freeze its vector later.

### 2026-12-22 — Claude Opus 5.5 — Planner (autonomous decision)

Ephemeral-event vector (round-2 open question) → A, with padding first: P1b-34 pads the ephemeral
plaintext in the spec, P1b-35 adds `sealEphemeral` / `openEphemeral` and appends the vector before
the freeze; P1b-21 now depends on P1b-35. B (freeze in Phase 7) rejected: it would add an entry to
`vectors-v2.json` after INVARIANT #8 freezes it. Premises and reasoning: `tasks/QUESTIONS.md`
§ Decided without the human. Revisit if: the human prefers another route.
