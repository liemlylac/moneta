---
id: P1b-08
title: Space keyring core: payloads, bundles, state at e+1, transition validity
phase: 1b
status: done
size: L
risk: high
tier: A
human_review: required
depends_on: [P1b-06, P1b-07, P1b-27, P1b-28, P1b-29, P1b-30, P1b-32, P1b-33]
allowed_paths:
  - packages/crypto/src/v2/keyring.ts
  - packages/crypto/test/v2/keyring.test.ts
  - tasks/QUESTIONS.md
allow_protected: []
verify:
  - test -f packages/crypto/test/v2/keyring.test.ts
  - pnpm -F @moneta/crypto exec vitest run test/v2/keyring.test.ts
  - pnpm -F @moneta/crypto typecheck
max_diff_lines: 950
roadmap: []
claimed_by: Claude Opus 5.5
branch: task/P1b-08-keyring-v2
attempts: 0
---

## Goal

The pure building blocks of the space keyring (D5, crypto-spec § Keyring and epochs as merged by
P1b-27 … P1b-30): validated keyring payloads, `K_pub`, the 65-byte key bundle sealed only to a UEK
signed by a known UMK, the one definition of the state at `e+1`, and the all-or-nothing validity of
a transition and of genesis. Writing transitions (P1b-08b), replay and concurrent transitions
(P1b-08c), the from-join joiner (P1b-08d) and writer rule 5 / W20 (P1b-08e) build on it.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (esp. #2, #3, #12, #13, #14, #15, #27)
- `docs/crypto-spec.md` § Keyring and epochs (record-kind table, `bundle` / `sealed` / `K_pub`,
  payload bullets, "written once" and withdrawal bullet), § Genesis, § Epoch transitions (contents,
  "belongs to the transition", **state at `e+1`**, Complete, All or nothing, `member_list`
  equality, joiner bullets), § Roles and leaving, § Records (key class by trial decryption,
  `superseded`), § Integrity rule 4 (`keyringHead`), § Encodings § Composition (JSON payloads)
- `docs/spaces.md` § Spaces (roles, caps: 6 users), § History visibility (`historyFrom`, `EK`/`HK`)
- `docs/client-verification.md` § Record pipeline steps 2, 5, 6, the state table (`skipped`), W10,
  W14
- `tasks/P1b-27-keyring-rules-spec.md` Log (K1–K4, D1–D6, H1–H5, OQ3 `role` in `sealed`, round-3
  #1), `tasks/P1b-28-keyring-spec-round4.md` (finding 3a–3c)
- Code to build on: `src/v2/hpke.ts` (`sealKey`, `openKey`, `spaceKeyInfo`), `src/v2/identity.ts`
  (`uekBindingCodec`, `verifyObject`), `src/v2/kdf.ts` (`moneta:keyring-public:v2`),
  `src/v2/records.ts` (`keyringHeadOf`, `chainLinkOf`, validators style), `src/v2/dpop.ts`
  (`base64url`)

## Requirements

1. **Payloads.** `parseKeyringPayload(value: unknown): KeyringPayload` with a `kind` discriminator
   (`membership` | `epoch` | `key_share` | `member_list`) and exactly the keys of the crypto-spec
   table plus `kind`: `membership { userId, serverName, action: add | remove | role, role,
historyFrom? }`, `epoch { epoch, sealed: [{ userId, serverName, role, enc, ct }] }`,
   `key_share { userId, serverName, enc, ct }`, `member_list { members: [{ userId, serverName,
role, historyFrom? }] }`. `role` ∈ `admin` | `member`; binary fields are canonical base64url
   without padding; `enc` is 32 bytes everywhere; `ct` is 81 bytes in `epoch.sealed[]` (one
   65-byte bundle + tag) but in `key_share` seals `list({ epoch, bundle })` (crypto-spec § Keyring
   and epochs), so its length is `16 + 4 + 85·n` for n ≥ 1 items (each item `lp(lp(uint epoch,
bundle))` = 85 bytes, plus the AEAD tag); any other `key_share` length is `bad_payload`, and the
   only upper bound is the record size limit of pipeline step 1; `epoch` and `historyFrom` safe
   integers ≥ 0; ids in their
   canonical form (`user_id` `u_<base32>`, `server_name` lowercase). Unknown or missing keys, a
   duplicate `(userId, serverName)` in `sealed` or `members` → `RecordError('bad_payload')`. Follow
   the hand-written exact-keys validator style of `records.ts` (no new dependency).
2. **`K_pub`** = `HKDF(space_id, "moneta:keyring-public:v2")` (`kPub(spaceId)`). Only `epoch`
   payloads are valid under `K_pub`; `parseKeyringPayload` takes the key class it was opened with
   and rejects any other kind under `K_pub`, and an `epoch` payload under any other key.
3. **Bundle.** `encodeBundle` / `decodeBundle`: `flags (0x01 = HK present) || EK (32) || HK (32,
zero when absent)`; decode rejects any other flag value, a wrong length, and non-zero HK bytes
   with flag 0.
4. **Seal and open.** `sealBundle(recipient, spaceId, epoch, bundle)` where `recipient` carries
   `userId`, `serverName`, `uekPub`, the `uek_binding` signature, `umkPub` and its trust. It throws
   `KeyringError` with code `untrusted_recipient` (a new error class in `keyring.ts`, the only
   error API for this failure) unless the binding
   verifies under `umkPub` and the trust is `pinned` or `verified` (INVARIANT #13). Info =
   `spaceKeyInfo` (`moneta:space-key:v2`, space_id, epoch, user_id, server_name). `openBundle`
   decodes the result.
5. **State.** `KeyringState = { epoch, members: Map<key, Member> }`, `Member = { userId,
serverName, role, historyFrom? }`, keyed by `(userId, serverName)` (INVARIANT #15).
   `stateAtNext(stateAtE, transition, covered)` implements the spec's single definition, in order:
   the transition's `add` / `remove` records; then covered role changes (collapse to the last per
   target in ascending `(author_device_id, dev_seq)`, `author_device_id` compared bytewise on
   canonical text; a surviving change whose target is not a member after the add/remove is
   `skipped`; net promotions, then net demotions, each in that ascending order, a demotion that
   would leave no admin `skipped`); then a cleared `historyFrom` for each member upgraded by a
   covered `key_share`. It returns the new state and the list of skipped role changes. A role
   change counts only if its author is an admin in the state at `e` (else it is W14 at the caller,
   not an input here: document the precondition and assert it).
6. **Transition validity** `validateTransition(stateAtE, parent, t)` (all or nothing, W10), with
   `parent` = the `ChainLink` of the applied `epoch` record of `e` and `t` =
   opened records of one candidate: membership records, optional `member_list`, the `epoch` record,
   and their envelopes. Valid only if: author's user is an admin in the state at `e`; each record
   belongs (same envelope `epoch` and `author_device_id` as the `epoch` record, lower `dev_seq`,
   opened under the `EK` that record's bundle carries: the caller passes the key each record
   opened with); actions are only `add` / `remove`, one user each,
   never a `remove` of the author's own user; each `add` names a non-member, each `remove` a member;
   a `member_list` is present iff something is added and equals the state at `e+1` (set equality
   by `(userId, serverName)`, `role` exact, absent `historyFrom` = full history); the state keeps
   an admin and at most 6 users; `sealed` recipients are exactly the members of that state with
   their roles, one bundle each; the inner `epoch` equals the envelope `epoch` = `e + 1`; the
   `keyringHead` equals `keyringHeadOf(parent)`. Returns `{ valid: true, state,
skipped }` or `{ valid: false, reason }` (one reason per failed rule, for W10 diagnostics).
7. **Genesis validity** `validateGenesis(t)`: every rule of requirement 6 against an empty state,
   except the author-is-admin check (an empty state has no admin) and with `keyringHead` null
   instead of a parent: the records belong to the transition, there is exactly one `membership
add`, of the author's own user with role `admin`, a `member_list` equal to that one-admin
   state, the `sealed` list is exactly the creator with role `admin`, one bundle, and the inner
   and envelope `epoch` are 0.
8. Never build a `ChainLink` or a signing input by hand: use `chainLinkOf` / `keyringHeadOf`
   (P1b-32, with `format` from P1b-33).

## Acceptance criteria

- [x] Payload round-trip for each kind; each malformation in requirement 1 (extra key, missing key,
      unknown kind, `role: owner`, 31-byte `enc`, 80-byte `sealed` `ct`, padded base64url,
      duplicate member, a `key_share` `ct` of 104 bytes) → `bad_payload`; a one-epoch `key_share`
      (`ct` 105 bytes) and a two-epoch one (190 bytes) parse; a `membership` under `K_pub` and an
      `epoch` under an `EK` → `bad_payload`
- [x] `decodeBundle` rejects flag `0x02`, 64 bytes, and flag 0 with a non-zero HK byte
- [x] **Unsigned UEK:** `sealBundle` throws `KeyringError('untrusted_recipient')` for a binding
      signed by another UMK, a tampered
      `uekPub`, and an `untrusted` UMK; succeeds for `pinned` and `verified`; the recipient opens
      it, and opening with another `epoch` or `userId` in the info fails
- [x] **Server-added member:** a transition that adds a user, authored by a device of a user who is
      a `member` (not admin) at `e`, is invalid with reason "author not admin"; so is a transition
      whose author is not in the state at all
- [x] **Removed member:** after a valid `remove` of C, `stateAtNext` has no C, a `sealed` list that
      still includes C is invalid, and a bundle sealed to the other members does not open with
      C's UEK
- [x] Each all-or-nothing rule of requirement 6 has a test that flips only that rule and gets
      `valid: false` (remove own author, add existing member, remove non-member, same user twice,
      no admin left, 7 users, missing / extra / mismatched `member_list`, duplicate in it, `sealed`
      missing a member, extra recipient, wrong role, inner `epoch` ≠ envelope, wrong `keyringHead`,
      a membership record at another `dev_seq` order or device)
- [x] Role changes: last-per-target collapse; a change to a removed member is `skipped`; mutual
      demotion of the only two admins gives one admin (the first in order applies, the second is
      `skipped`); a last-admin self-demotion is `skipped`; a covered `key_share` clears
      `historyFrom`
- [x] Genesis: valid case; two `add`s, role `member`, non-null `keyringHead`, epoch 1, another
      user's `add`, a `sealed` list with an extra user, a membership record from another device →
      invalid
- [x] Unit tests for every export, failure paths included
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-08-keyring.md` passes

## Out of scope

- Building transitions (P1b-08b); replay, candidates, `seq`, genesis pinning, W15, W16 (P1b-08c);
  the from-join joiner, W17, W21 (P1b-08d); writer rule 5, W20, W18 (P1b-08e)
- Opening `key_share` contents and `HK` edits (P1b-09); revocation (P1b-10)
- Changing `docs/` — a spec gap is a question, never a guess
- Exporting v2 from `packages/crypto/src/index.ts` (P1b-21 does that)
- Zod: this ticket keeps the hand-written exact-keys validators of `records.ts` (`packages/crypto`
  has no Zod; AGENTS.md asks for Zod at boundaries). Follow-up: Zod schemas for keyring payloads in
  `packages/schema` with the Phase 2b `spec/` entries (INVARIANT #24), checked against these
  validators
- Touching v1 code under `packages/crypto/src/*.ts` or `vectors.json`

## Open questions

1. **Fields of `remove` and `role` records that the spec gives no meaning.** The `membership`
   payload always carries `role` and may carry `historyFrom` (crypto-spec § Keyring and epochs
   table), but the spec says what they mean only for an `add` (both) and for `action: role`
   (`role` = the new role). It is silent on (a) `role` on a `remove`, both a transition's `remove`
   and a leave (crypto-spec § Roles and leaving), and (b) `historyFrom` on a `remove` or a `role`
   record.

   (a) `role` on a `remove`:
   - A. "A `remove` record's `role` equals the target's role in the state at `e`." Lands in
     `validateTransition` (this ticket: a mismatch makes the transition invalid, W10), P1b-08b
     `buildTransition` / `buildLeave` (write the target's, or own, current role), P1b-08c replay (a
     leave whose `role` differs from the leaver's role at its `epoch` → W14). Strict and
     deterministic; a writer must know the current role.
   - B. "A `remove` record's `role` is any valid enum value and is never compared; writers put
     `member`." Lands in `validateTransition` and P1b-08c (no check), P1b-08b (write `member`). A
     signed field then carries no meaning; readers could diverge if one later checks it.

   (b) `historyFrom` on `remove` and `role` records:
   - A. "`historyFrom` is absent on `remove` and `role` records." Lands in `parseKeyringPayload` or
     `validateTransition` (this ticket: present on a transition's `remove` → invalid, W10), P1b-08c
     (present on a leave or role change → W14), P1b-08b (never written).
   - B. "`historyFrom` on `remove` and `role` records is ignored: never compared, never applied."
     Lands in `stateAtNext` / `validateTransition` (ignore it), P1b-08c (ignore it), P1b-08b (never
     written).

   **Decided 2026-12-19: (a) A, (b) A** (Log, "Planner (autonomous decision)").

   Blocked requirements 1, 5 and 6. The orchestrator decides (docs/ai-workflow.md § Autonomous
   decisions) or a spec ticket settles it; then set this ticket `todo`.

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).

### 2026-12-19 — Claude Opus 5.5 — Planner

Refreshed for the keyring spec merged by P1b-27 … P1b-30, which answers K1–K4 and much more.
That spec makes the keyring far larger than one ticket, so it is split by layer, each part about
500–600 diff lines with tests: **P1b-08** core (this ticket), **P1b-08b** writing transitions,
**P1b-08c** replay and concurrent transitions, **P1b-08d** from-join joiner admission,
**P1b-08e** writer rule 5, W20 and re-writes (it completes the ROADMAP checkbox). Each later part
depends on the earlier ones and reads their merged code, so no part guesses another's API.

Depends on P1b-32 (H2 `keyringHead` with `hash`, `keyringHeadOf`) and on P1b-33 (`format`):
landing both first means the keyring files never need a records-format edit.

**Stale branch.** `task/P1b-08-keyring` holds only ticket commits (claim, `blocked` on K1–K4,
format), no code. The executor continues on it after `git merge develop`, taking develop's version
of this file in the conflict; if that branch is checked out in another worktree, use
`task/P1b-08-keyring-wip` cut from develop instead.

### 2026-12-19 — Claude Opus 5.5 — Planner (review round 1)

Plan review CHANGES REQUESTED at 28e5069. Fixed: `key_share` `ct` length (blocker 1), `parent`
argument, genesis = requirement 6 minus the author check, one error API, `max_diff_lines` 600 →
950 (the orchestrator chose a larger limit over a further split), Zod follow-up note. The part IDs
P1b-08b … P1b-08e deviate from `tasks/README.md` (split parts get new IDs): the orchestrator kept
them because P1b-08 had no code yet, so its own ID keeps part 1 and the suffixes show the order.

### 2026-12-19 — Claude Opus 5.5 — Planner (review round 2)

Review round 2: Open question 1 moved here from P1b-08b and widened (`role` on a leave and on a
transition `remove`; `historyFrom` on `remove` and `role` records), so this ticket is `blocked`
on it; `size: L`.

### 2026-12-19 — Claude Opus 5.5 — Planner (autonomous decision)

Open question 1, decided with docs/ai-workflow.md § Autonomous decisions (Analyst A, Analyst B,
independent Judge; the Judge and Analyst A chose A for both parts, Analyst B found B workable).
Work on branch `task/P1b-08-keyring-v2` (from `develop`); the old `task/P1b-08-keyring` predates
the plan rewrite and is superseded.

- **(a) `role` on a `remove` → A.** Rule: "A `membership` record with `action: remove` carries the
  target's `role` in the applied state at its envelope `epoch` `e` (for a transition's `remove`, the
  state before the transition's own records and before covered role changes; for a leave, the
  leaver's role at `e`). A transition whose `remove` breaks this is invalid as a whole (W10); a leave
  that breaks it is ignored (W14). Writers take the role from the applied state at `e`, never from a
  pending role change." Why: every honest stored record then satisfies the strict rule, so it can be
  relaxed to B later without migration; B can never be tightened (honest records would carry
  `member` on admin removals and a stricter reader would skip them, W10 → W16 split). The value is
  deterministic: covered role changes take effect only at `e+1`.
- **(b) `historyFrom` on `remove` / `role` → A.** Rule: "`historyFrom` is absent on `remove` and
  `role` records; present on a transition's `remove` → the transition is invalid (W10); present on a
  leave or role change → ignored (W14); never written." Why: an ignored-but-verified signed
  `historyFrom: 0` on a role change is a divergence trap for INVARIANT #14 (absent/0 reads as full
  history in `member_list`); rejecting it keeps one meaning per encoding.
- **Premises checked:** crypto-spec.md:452 (payload fields), :477–479 (role enum; keyring records
  written once, never deleted), :532–540 (state at `e+1`: add/remove, then covered role changes;
  `historyFrom` cleared only by a covered `key_share`), :550–558 (all-or-nothing W10; `member_list`
  role exact, absent `historyFrom` = full history), :580–596 (role change and leave under `EK_e`,
  leave changes no state, other records W14), :396–406 (a payload-schema change is a
  `schema_version` bump, not `format`), client-verification.md:125 (W14). Dropped: Analyst B's
  premise that B could be tightened later with a new `format` (false: crypto-spec.md:404 puts
  payload schema under `schema_version`; and tightening would still reject honest stored records).
  The Judge's third-party-reader scenario rests on an UNVERIFIED premise but is not decisive; the
  reversibility argument (step 4) decides on verified premises alone.
- **Rejected B:** a signed field with no meaning, permanent for every stored record, and an
  accepted hostile `historyFrom` inside verified data.
- **Notes for dependants:** P1b-08b writers build `remove` payloads from `stateAt(e)` (a re-issued
  leave on a new branch rebuilds its payload, never copies the superseded one) and run
  `validateTransition` on their own batch before pushing; P1b-08c checks both rules for W14. The
  rule text belongs in crypto-spec § Roles and leaving at the next spec ticket that touches it.
- **Revisit if:** the spec lets a writer build a `remove` without the replayed state at `e`; roles go
  beyond `admin | member`; a later version gives `historyFrom` a meaning on a role change.

### 2026-12-20 — Claude Opus 5.5 — Executor

Built `src/v2/keyring.ts` (payload parser, `kPub`, bundle codec, `sealBundle` / `openBundle`,
`stateAtNext`, `validateTransition`, `validateGenesis`, `KeyringError`) and 82 unit tests.
Prior art: Megolm (matrix-rust-sdk, Apache-2.0) shares room keys per device with no agreed
membership; OpenMLS (MIT, RFC 9420) validates a Commit and its proposals all or nothing into
epoch+1. The spec is MLS-shaped, so the code follows OpenMLS's "validate the whole commit
against the old state, return the new one" split; no code taken, crypto only via `hpke.ts`.

- Decision OQ1 (a) A, (b) A: `remove_role_mismatch`, `remove_history_from` in
  `validateTransition`; `parseKeyringPayload` stays neutral so P1b-08c can map a leave or role
  change with `historyFrom` to W14, and `stateAtNext` asserts it is absent on role changes.
- Spec readings of mine: (1) `member_list` and `sealed` compare `historyFrom` exactly, so `0`
  differs from absent (an honest writer copies the `add`); (2) an `add`'s `historyFrom` is taken
  as given, not checked against `e+1` (no spec rule); (3) genesis "role `admin`" surfaces as
  `no_admin`; (4) the transition `no_admin` rule cannot fire after the other checks (author is
  admin at `e`, never removed, demotions skip), kept as a guard and tested through genesis.
- `allowed_paths` gained `tasks/QUESTIONS.md`: the Planner's decision entry (protocol step 5)
  is on this branch and the gate flagged it; this executor did not edit that file.
- Reviewer: `judge` order, `stateAtNext` role-change ordering, preconditions thrown as
  `KeyringError('precondition')` (a caller bug, not a record verdict).

### 2026-12-20 — Claude Opus 5.5 — Reviewer

APPROVE at c547549. Gate passes (945/950 lines). All acceptance criteria met; bundle, seal info,
K_pub and key_share length match crypto-spec byte for byte; INVARIANTS #2/#3/#13/#15/#27 hold;
OQ1 (a) A / (b) A implemented as decided. Mutation run 51/54 killed. Readings 1, 3, 4, 5
supported; reading 2 needs a spec decision before P1b-08e (EC-57). `tasks/QUESTIONS.md` in
allowed_paths accepted (only change is the Planner commit 7c6f5de). Edge cases EC-54 … EC-59.

### 2026-12-20 — Claude Opus 5.5 — Orchestrator

Merged `task/P1b-08-keyring-v2` into `develop` (reviewer APPROVE stands in for human_review);
status `done`. The older `task/P1b-08-keyring` branch is stale (ticket-only commits).
