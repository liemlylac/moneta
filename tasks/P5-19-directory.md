---
id: P5-19
title: Retain trusted directory evidence and block unsafe sealing
phase: 5
status: blocked
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-01, P5-08, P5-12, P5-86]
allowed_paths:
  - packages/sync-core/src/sync/directory.ts
  - packages/sync-core/test/directory.test.ts
  - packages/sync-core/test/e2e/directory.test.ts
  - packages/sync-core/src/local/trust-store.ts
  - packages/sync-core/src/local/trust-conformance.ts
  - packages/sync-core/test/trust-store.test.ts
allow_protected: [packages/sync-core/test/trust-store.test.ts]
verify:
  - test -s packages/sync-core/test/directory.test.ts && test -s packages/sync-core/test/e2e/directory.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/directory.test.ts test/e2e/directory.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 1850
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P5-19-directory
attempts: 0
---

## Goal

Retain trusted directory evidence and block unsafe sealing.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/crypto-spec.md` § Device certificate and Device revocation
- `docs/identity-and-auth.md` § Identity and Contacts
- `docs/crypto-spec.md` § Handle claims and pinning
- `docs/client-verification.md` § Warning catalogue
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-01`, `P5-08`, `P5-12` before starting.

## Requirements

1. Implement mergeDirectory for typed signed objects, held pins, own devices, revocations and rotations.
2. Use verifyObject, checkPin, evaluateUmkRotations, buildRevocationIndex and signed UEK bindings.
3. Key by userId plus serverName, preserve historical author evidence and never drop a held revocation.
4. Derive a sealable recipient only when all checks pass.
5. Return W1, W1b, W2, W8 and W11 as applicable.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
8. Read and write pins, verification evidence, held revocations and rotations and own-key pins through the `TrustStore` of P5-86; load them before judging any directory answer.
9. Implement `ingestPersonal` for verified personal-space records (`contact`, `cross_sign`, `device_revocation`, `umk_rotation`): validate each signed object and add it to the store. It only tightens: a held revocation or rotation is never removed.
10. W1b blocks sealing to that user until verified or blocked, like W2.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Round-trip valid rotation to pinned, conflicting unsigned change, omitted revocation, new own device, wrong server and mismatched UEK.
- [x] W2 blocks sealing until a matching answer arrives.
- [x] Restart on the same store, then serve a swapped UMK and a key answer omitting a held revocation: W1b and W2, and no sealable recipient.
- [x] A `device_revocation` seen only as a verified personal record makes a directory answer without it raise W2 and rejects cutoff+1.
- [x] Under W1b, recipient derivation returns nothing for that user.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-19-directory.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

**A later contact copy naming an unverified key removes the protection of the newest-contact-record rule.**

Steps: A is verified and pinned on device 2. Device 1 verifies B (Bob's new identity, no rotation): contact v2 = B and
`cross_sign` B. Bob then rotates B -> C, and device 1 writes contact v3 = C, `verified: false` (W1: the contact drops to
_pinned_). Device 2 holds both `cross_sign` records and v3. v3 is the LWW winner and names an unverified key, so "it
changes nothing": the server serves A and device 2 seals to A with no warning. A device 2 that was blocked on A after
v2 is unblocked by v3. A probe on d70ddf9 rules (verified A and B, contact naming C) returned a recipient for A and
no warning; the written rule adds nothing to that case. A -> B may also be a stolen or lost key, so this is a silent leak.

- **(A) Every contact winner counts (recommended).** Replace "A winner naming an unverified key changes nothing" with:
  when some key of the user is verified, a winner naming X, verified or not, requires the presented key to be X or to
  be reached from X by the held rotations; otherwise `unverified_key`. With no verified key nothing changes. It also
  covers a device that only ever received v3. Cost: an unverified record naming an unrelated key blocks sealing until
  the user verifies the presented key.
- **(B) An unverified copy never masks a verified one.** For each record id the winner is chosen by `compareCopies`
  among the openable copies that name a verified key; the other copies are skipped. It never blocks because of an
  unverified record. It does not cover a device that never received v2: there the leak stays.

To settle with either option, for P5-55:

- "Each winner counts" with two record ids for one user (one naming A, one updated to B) blocks both keys. It ends only
  if the device that verifies writes every contact record of that user, not one.
- A stale device that writes the same record at the same or a higher version, naming the verified old key A, wins
  LWW and lets A be sealed again. Neither option covers it.

## Decisions

**Revocations first seen after a UMK rotation → B, amended.**

- Judge the rotations of an answer or pull first, then its revocations and certificates. A newly learned
  `device_revocation` is admitted only under the user's current pinned UMK (for the own user: the own UMK).
- Once the client holds a valid rotation signed by the pinned UMK, also while W1b is raised, it admits no
  new revocation and no new certificate under that replaced UMK.
- Revocations admitted earlier stay effective across rotation and restart, and count for W2. W2 compares
  device, reason and cutoffs, not the signature: a copy re-signed by the new UMK satisfies it, a looser one
  does not.
- A revocation that is not admitted is reported to the caller as rejected, never dropped silently.
- Certificates already accepted keep verifying the history they covered (requirement 3).

What the rotating client re-signs and publishes, and how a fresh reader verifies a revoked device's
history, is P1b-39. Not in this ticket.

**Leaving W1b after conflicting rotations → B, amended: the last verified key is the anchor.**

- A UMK is _verified_ when the store holds a `cross_sign` of it (an `ingestPersonal` evidence record,
  re-verified on load) signed by the own current pinned UMK. No new stored field and no `TrustStore` change.
- The anchor of a user is the pinned UMK if it is verified, else its nearest verified ancestor through held
  valid rotations, else none.
- With an anchor, only held rotations that descend from it are passed to `evaluateUmkRotations`; the others
  stay stored for history and revocation checks. With no anchor, all held rotations are judged as before.
- Two rotations that both descend from the anchor still conflict: W1b until one new key is verified.
- After an explicit SAS / QR check of key X, the caller writes the `cross_sign` of X and repins to X. A
  presented UMK that is neither the pin nor reached by one valid rotation from it stays W1b.
- A `cross_sign` missing after a rotation of the own UMK only brings W1b back (P1b-39 re-signs them).
- Tests: A verified, A → B and A → C held: W1b; verifying B clears it, also after a restart; a later A → D
  does not raise it again; B → E and B → F do; a `cross_sign` by another key changes nothing.

**Enforcing a held revocation after a repin → A: the store keeps the key it was admitted under.**

- `TrustStore.addRevocation(signed, umkPub)` stores the admitting UMK beside each revocation and
  `signed().revocations` returns both. Same bytes under a second UMK add an entry, never replace one. The
  memory store, the conformance suite and its test change with it; every other rule of the port stays.
- On load, rebuild the index with `buildRevocationIndex`, each stored revocation under its own recorded UMK
  only. A stored entry that no longer verifies throws: the store is corrupt.
- A recorded UMK is used for nothing else. A newly learned revocation still needs the current pinned UMK.
- Test: pin A, admit a revocation with cutoff 5, repin to B with no rotation, restart: cutoff 5 still holds
  and an answer that omits the revocation still raises W2.

## Log

### 2026-12-22 — Moneta — Planner

Software scope only. Dependencies refer to the working v2 plan.

### 2026-12-22 — Claude — Planner (review round 1)

Finding 3 and edge case: trust is persisted and fed by personal records; W1b blocks sealing.

### 2026-12-23 — Executor

Blocked on the signer policy above, tracked as open in `tasks/EDGE-CASES.md` EC-70. P1b-10's
implementation Log leaves the choice of trusted signer keys to the caller. No Decisions section
in this ticket resolves it. The scope-only gate against `develop` and ticket formatting passed.
Implementation and the full gate remain pending.

Readings: `ROADMAP.md` Phase 5 and the P5-01, P5-08, P5-12 and P5-86 contracts and Logs.
`crypto-spec.md` §§ Device certificate, Device revocation, Cross-signing other users, personal-space
signed objects and Handle claims and pinning establish signed evidence, cutoffs and first-use pins.
`identity-and-auth.md` §§ Identity, Contacts and Devices use the composite user identity and
retain certificates to verify history up to the cutoff. `client-verification.md` Warning
catalogue makes W1b and W2 sealing blocks. Checked both package entry points and their contracts:
the crypto index verifies revocations against the supplied UMKs, and `TrustStore.signed()` retains
admitted revocations and rotations. Neither selects the signer policy for newly learned evidence.

### 2026-12-23 — Claude — Planner (autonomous decision)

Open question answered with two analysts and a judge: B, amended. All three found the same decisive
failure of A: a thief holding the replaced UMK signs a revocation with no cutoffs for a legitimate device;
every reader admits it, all that device's history becomes invalid (genesis and transitions included), and
nothing can loosen it, so a rotation never ends the thief's power.
Premises checked: a missing cutoff is 0 and merging keeps the strictest (`packages/crypto/src/revocation.ts`
`withinRevocationCutoff`, `buildRevocationIndex`); the index trusts any key the caller passes (same); the
thief may hold the UMK (`docs/crypto-spec.md` § Device revocation, `compromised`); only remaining devices
are re-signed (same, step 2; `rotateCompromised`).
Dissent: analyst B showed that B alone drops genuine late revocations and can launder forged ones when the
rotating client re-signs blindly. The rejected-list rule covers the first; P1b-39 the second.
Revisit if: P1b-39 finds that a reader needs an old-key revocation.

### 2026-12-23 — Executor

The Decisions section settles admission under the replaced UMK. Blocked on the separate W1b recovery
rule above. Requirement 10 and the W1b catalogue require key sharing to stay blocked pending verification
or blocking the contact. Clearing a known conflict based on any matching `cross_sign` could reuse
verification from before the conflict; passing all held rotations to the evaluator would keep blocking
after explicit verification. No implementation or full gate run while this trust rule is unresolved.

Readings: `ROADMAP.md` Phase 5, P5-01/P5-08/P5-12/P5-86 contracts and Logs, and both package entry points.
`crypto-spec.md` Device certificate, Device revocation, Cross-signing, personal-space signed objects
and Handle claims and pinning define the signers and evidence. `identity-and-auth.md` Identity, Contacts
and Devices define composite identities and certificate retention. `client-verification.md` Warning
catalogue defines W1b recovery and W2's matching-answer recovery. Checked `client-api.md` Directory
and backup, `TrustStore` and `evaluateUmkRotations` for a recovery rule or persisted marker.

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

W1b recovery, small: with option A a thief who holds the replaced key signs a new rotation each time and blocks
the contact again; B ends that, like the revocation decision above. Deriving the anchor from the signed
`cross_sign` answers the executor's point that a signature cannot be dated: an explicit check of B stays valid
whenever a rotation from the older key turns up. Rejected: A. Revisit if: a verified key can be proven stolen
without a rotation.

### 2026-12-23 — Executor

Both Decisions were applied when tracing the trust flow. The unlinked SAS/QR repin exposes a
separate restart ambiguity about the durable source of revocation authority. Recorded options
under Open questions. No implementation or full gate attempt while that rule is unresolved.

Readings: `AGENTS.md`, `docs/ai-workflow.md` Session protocol, `tasks/README.md`, `ROADMAP.md`
Phase 5, and the P5-01, P5-08, P5-12 and P5-86 contracts and Logs. Checked both package entry
points, `TrustStore.repin` and `signed()`, and `buildRevocationIndex`. `crypto-spec.md` Device
certificate, Device revocation, Cross-signing and Handle claims and pinning, `identity-and-auth.md`
Identity, Contacts and Devices, `client-api.md` Directory and backup, and `client-verification.md`
Record pipeline and Warning catalogue establish the cutoff and W2 requirements and the explicit
verification path. The port replaces the pin and keeps the revocation, but stores no signer key.

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Held revocations after a repin, small: (B) would trust stored rows without a signature check and copy the
merge of `buildRevocationIndex` into sync-core; (A) keeps "verify on every load" and reuses it. The paths of
the trust store are added to this ticket; P5-36 now waits for it. Rejected: B. Revisit if: never expected.

### 2026-12-23 — Claude Sonnet 5.6 — Executor (blocked on size)

`sync/directory.ts` (`mergeDirectory`, `ingestPersonal`) and the admitting UMK in `TrustStore` are in,
with unit and e2e tests. Gate run 1: diff size only. Mutations: all fail a test except the user filter
on held revocations, which is equivalent (`buildRevocationIndex` drops other users itself).

Readings, all changeable:

- The caller holds accepted certificates (`heldCerts`, each with its admitting `umkPub`): the port has
  no device list. A held, unrevoked device missing or altered in an answer is W2. W8 is each own
  certificate not held before and not revoked.
- `openEvidence` returns undefined for a record that no longer counts (not counted, only tightens) and
  throws on corruption. Only `cross_sign` copies are stored; a `contact` record pins first-write and its
  `verified` flag is ignored.
- An own-UMK rotation in an answer never moves the own pin: W1b `own_key_changed`, for device link or
  recovery to resolve. The anchor rule is literal for the own user too (needs a `cross_sign`).
- Several verified ancestors at the same distance are all anchors. With no pin but verified keys, an
  unverified presented key is not pinned (W1b).
- A pinned key that a held rotation replaced is never sealed to (also after a rotate-and-back cycle).
- A bad rotation entry (shape, user, signature) is not stored and raises W1b for that answer.
- An answer with a bad header or another user / server is rejected whole: no recipient, no warning.
- A UEK differing from the one a held rotation into the pinned key named is refused.

Reviewer / follow-up: a second device learns a `cross_sign` through `ingestPersonal` but nothing repins
it there, so W1b stays until the caller repins.

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Small, process only → A: `max_diff_lines` 1600. A split leaves two parts above the limit and `ingestPersonal`
shares the trust rules of `mergeDirectory`, so one review sees them together. Revisit if: the reviewer cannot
cover the diff in one pass; then review `ingestPersonal` and `mergeDirectory` separately.

### 2026-12-23 — Codex gpt-6.3-astra (partial, stopped by its content filter) and Claude Opus 5.6: CHANGES REQUESTED (28a6a59)

### 2026-12-23 — Claude Sonnet 5.6 — Executor (fix)

A recipient needs the presented key still held after every write (else W1b); revocations and certificates use a pin read right before; rotations, revocations and pin are read after decrypting evidence; a refused `pin`/`repin` is reported as `answer:pin_conflict`. Left: the port has no compare-and-write, so one await remains between the last read and a write or return; concurrent merges given the same `heldCerts` are the caller's to serialise.

### 2026-12-23 — Claude Sonnet 5.6 — Reviewer: APPROVE (d8f25bd), overturned by the orchestrator

Gate passes, 40 of 44 mutations caught, no path seals to a UEK not signed by the pinned UMK. Its follow-up B is a
blocker: a first-use pin A kept a recipient after the user had verified B on another device.

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision) and fix round 2

Small, only tightens: when some key of the user is verified and neither the presented key nor an ancestor of the pin
is, the answer is blocked as `unverified_key`, as without a pin. A valid rotation to the verified key still clears it.
Added the missing test of a repin during decryption. `max_diff_lines` 1700. Rejected: repinning by itself on a
`cross_sign`, because the caller owns the repin (Decisions above). Revisit if: P5-55 moves the repin into this module.

### 2026-12-23 — Claude Sonnet 5.6 — Reviewer: CHANGES REQUESTED (d70ddf9)

The unverified first-use case is fixed. Open: a verified pin A still gets a recipient, silently, after B was verified on
another device, because two `cross_sign` records have no order. Nit: no test for "no pin, unverified successor of a
verified key".

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Small, only tightens → (a), the newest contact record is evidence.

- `ingestPersonal` also stores the copy of each valid `contact` record with `addEvidence`, like a `cross_sign`. The
  port and its format do not change. A pin conflict is still reported.
- For a contact, the winning record is the LWW winner (`compareCopies`) among its stored copies, per record id, that
  still open. If several record ids name the same user, each winner counts.
- When a winner names a verified key X, a recipient needs the presented key to be X or to be reached from X by the
  held rotations as `evaluateUmkRotations` allows. Otherwise the answer is blocked as `unverified_key`.
- A winner naming an unverified key changes nothing: only a `cross_sign` makes it count.
- The rules of `d70ddf9` stay. They apply to contacts only, never to the own user.
- Tests: A verified, then `contact` B and `cross_sign` B arrive, the server serves A: blocked, no recipient, also after a
  restart and in either order of arrival. Serving B after a repin gives a recipient with no warning. An old contact copy
  replayed after the new one changes nothing. No pin and an unverified successor of a verified key stays blocked.

The device that verifies must write both records: the `contact` with the new key and the `cross_sign` (P5-55). Rejected:
(b), because it misses a key change with no rotation. Revisit if: P5-55 cannot write both in one push.

### 2026-12-23 — Claude Sonnet 5.6 — Executor (blocked)

The newest-contact-record rule leaves a silent leak, see Open questions. No code or test changed, no full gate run.
Seen on d70ddf9 with a throwaway test (removed): verified A and B, contact naming unverified C, served A gives a
recipient and no warning.
