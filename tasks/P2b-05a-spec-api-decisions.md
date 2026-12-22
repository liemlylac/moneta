---
id: P2b-05a
title: Spec the client API design decisions (login identity, pepper, contact note, sessions, genesis, DTO strictness, seen)
phase: 2b
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P2b-04]
allowed_paths:
  - docs/crypto-spec.md
  - docs/identity-and-auth.md
  - docs/sync-protocol.md
  - docs/spaces.md
  - docs/server.md
  - docs/client-verification.md
  - docs/architecture.md
  - docs/configuration.md
  - tasks/P2b-05a-spec-api-decisions.md
  - tasks/QUESTIONS.md
allow_protected:
  - docs/crypto-spec.md
  - docs/identity-and-auth.md
  - docs/sync-protocol.md
  - docs/spaces.md
  - docs/server.md
  - docs/client-verification.md
  - docs/architecture.md
  - docs/configuration.md
verify:
  - grep -q '^#### Pepper transport' docs/crypto-spec.md
  - test -z "$(grep -n 'Sessions without a device certificate' docs/identity-and-auth.md)"
  - grep -q '^### Before genesis' docs/sync-protocol.md
  - grep -q '^### Response bodies' docs/sync-protocol.md
  - pnpm format:check
max_diff_lines: 900
roadmap: []
claimed_by: Claude Sonnet 5.5
branch: task/P2b-05a-spec-api-decisions
attempts: 0
---

## Goal

The design choices that the client API catalogue (P2b-05b, P2b-05c) and the sync DTOs (P2b-10)
cannot make on their own are decided and written into the spec. Each one changes security or
compatibility behaviour, so each needs a human answer or a recorded autonomous decision
(`docs/ai-workflow.md` § Autonomous decisions). This ticket is `blocked` until then; once every
question below is answered, set it to `todo` and write the chosen rule text.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #1, #8, #11, #15, #16, #20, #22, #27
- `docs/crypto-spec.md` § Recovery-key escrow (lines 145–188, in particular 163–165 and 173),
  § Device link (line 131: the device-link channel rides the `keys` role's to-device inbox),
  § Integrity rules 4 and 7, § Encodings, § Test vectors
- `docs/identity-and-auth.md` § Identity, § Contacts, § Login, § After login, § Devices
- `docs/sync-protocol.md` § Listing spaces, § Push, § Errors (P2b-04)
- `docs/spaces.md` § Spaces; `docs/server.md` § Storage ports, § What the server is trusted for
- `docs/configuration.md` § `limits` (`max_record_size`), § `registration`
- `packages/crypto/src/opaque.ts` (`identifiers()`), `escrow.ts`, `integrity.ts`

## Requirements

After every Open question is answered: write each chosen rule into the file it names, with what
the client checks and shows when a hostile server breaks it; log the answer per question; list in
the Log every `packages/crypto` follow-up ticket the answers create, for the Planner.

Where each answer goes: Q1 identity-and-auth § Login and crypto-spec line 173; Q2 a new
`#### Pepper transport` in crypto-spec § Recovery-key escrow; Q3 identity-and-auth § Contacts;
Q4 a new `### Sessions without a device certificate` in identity-and-auth; Q5 a new
`### Before genesis` in sync-protocol; Q6 a new `### Response bodies` under sync-protocol
§ Errors; Q7 crypto-spec § Integrity rules 4 and 7.

## Acceptance criteria

- [x] Every Open question answered (human or autonomous decision recorded in Log and
      `tasks/QUESTIONS.md`), and its rule written in the named file
- [ ] No answer breaks an INVARIANT or changes `vectors-v2.json`
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-05a-spec-api-decisions.md` passes
- [ ] Human (or a different-vendor reviewer standing in) approves

## Out of scope

- The endpoint catalogue itself (P2b-05b, P2b-05c); code.

## Open questions

### Q1 — OPAQUE login identity (crypto-spec § Recovery-key escrow, identity-and-auth § Login)

`opaque.ts` uses `user_id` as the OPAQUE client identity for login. A client logging in by email
on a fresh device must learn its `user_id` before finishing, so the server reveals the
email ↔ `user_id` link (email is private, `user_id` is public through username lookup) to anyone
who knows an email.

- **(A)** Rule text: "The login OPAQUE registration uses `login:<email in canonical form>` as
  client identity; its credential identifier stays `user_id` (server-side only). The server
  returns `userId` only in the login finish answer. Changing the email re-registers OPAQUE with
  the password. SSO accounts are unaffected." INVARIANT #15: compatible — the email is bound only
  into the OPAQUE transcript, not into any key, signature or membership. crypto-spec:163–165
  (`pepper`, `stretched`, `escrow_key`): unchanged; the escrow registration keeps
  `escrow:<user_id>` (line 173), which the client knows after login. Needs a `packages/crypto`
  follow-up in `opaque.ts`; no OPAQUE vector exists in `vectors-v2.json`.
- **(B)** Rule text: "Login start takes the email and returns `userId` with the OPAQUE answer; for
  an unknown email the server returns a deterministic fake `user_id` (HMAC of the email hash under
  a server secret) and a fake OPAQUE record. Anyone who knows an email can test whether it belongs
  to a known `user_id`; listed under architecture.md § Accepted metadata leakage." INVARIANT #15:
  compatible. crypto-spec:163–165 and 173: unchanged; no crypto change.

### Q2 — Pepper transport (crypto-spec § Recovery-key escrow, line 176)

"Returns `pepper` inside the OPAQUE session" has no construction.

- **(A)** Rule text: "`pepper_key = HKDF(session_key, "moneta:escrow-pepper:v2")`;
  `sealed_pepper = 0x02 ‖ nonce ‖ XChaCha20-Poly1305(pepper_key, nonce, pepper, AAD)`,
  `AAD = lp("moneta:escrow-pepper:v2", user_id, server_name)`; sent in the escrow check finish
  answer." Vector: a separate new file (e.g. `vectors-v2-escrow-pepper.json`) leaves the frozen
  `vectors-v2.json` untouched; whether a second vector file is allowed after the freeze is part of
  this answer. Needs a `packages/crypto` follow-up.
- **(B)** Rule text: "After a successful OPAQUE finish the server sends `pepper` (base64url) in
  the escrow check finish answer, protected only by TLS." Simpler; the pepper is then visible to
  anything that terminates TLS (reverse proxy, request logs). No crypto change.

### Q3 — Contact request note (identity-and-auth § Contacts)

The note is content (INVARIANT #1 spirit), and the request is server-mediated.

- **(A)** Rule text: "The note is sealed with HPKE to the recipient's UEK, with
  `info = lp(label, request_id, from_user, from_server, to_user, to_server)` and
  `label = "moneta:contact-note:v2"` (sender and recipient as `user_id` / `server_name`), padded
  to 256 bytes, at most 200 characters, and signed by the sending device's DSK (ES256) over
  `lp(label, request_id, enc, ct)`, with that device's certificate attached; the recipient shows
  the note only after the signature verifies and the certificate chains to the sender's pinned or
  first-use UMK (the INVARIANT #12 pattern used for records)." Needs a `packages/crypto`
  follow-up (HPKE seal of a note, signing input).
- **(A′)** As (A), but signed by the sender's UMK instead of a DSK, verified directly against the
  pinned or first-use UMK. No certificate to attach; it puts UMK signing (today for certificates,
  handle claims, cross-signs, revocations) on a routine per-request path.
- **(B)** Rule text: "Contact requests carry no note in v1." No crypto change; a note can be added
  later behind a capability.

### Q4 — What an authenticated session without a device certificate may call (identity-and-auth)

Between registration / login and the upload of the first device certificate (registration order:
account → recovery key → escrow → keys uploaded), a session exists with a DPoP key but no
certificate in the key directory.

- **(A)** Rule text: "A session whose DPoP key has no registered device certificate may call only:
  its own device-certificate upload; escrow registration and check; the to-device inbox for its
  own user (which carries the device-link channel); backup-blob download for its own user and a
  read of its own key-directory entry (both needed by recovery-key and escrow restore; the blob is
  useless without the recovery key or escrow password plus `pepper`); logout. It may upload the UMK, UEK binding
  and backup blob only while the account has no UMK yet (first registration). Once a UMK exists,
  the user's keys change only through a `umk_rotation` signed by the old and the new UMK, and a
  backup-blob put needs a session with a certified device. Everything else returns `forbidden`
  with code `device_not_registered`." The devices list is left out: an uncertified session (a
  stolen password on a fresh machine) would learn the user's device set, and the restore flow
  does not need it.
- **(B)** Rule text: "Registration finish and login finish require the device certificate in the
  same request; no session exists without one." A fresh device that recovers by device link or
  escrow must then hold the UMK before it can log in, which reorders the restore flow.

### Q5 — Server state before genesis (sync-protocol, spaces.md § Spaces)

- **(A)** Rule text: "`POST spaces` stores `{ space_id, kind, parent_space_id?, home_server,
creator user_id }` and a pending-genesis flag; until the creator's genesis transition is
  accepted, only the creator's devices may push to the space, only a genesis batch is accepted,
  and the space is not listed for anyone else. An unused pending space is purged after 24 hours."
- **(B)** Rule text: "No create call: the first accepted genesis push creates the space; `kind`
  and `parent_space_id` travel as query parameters of that push." Fewer endpoints; the push path
  then creates partitions, which `server.md` § Storage ports rule 1 must allow.

### Q6 — Response DTO strictness (P2b-04 item 14)

Request bodies are closed (unknown keys rejected by the server). For responses:

- **(A)** Rule text: "v1 response bodies are closed: a client rejects unknown keys. A server adds
  a response field only behind a capability the client asked for, or in a new API version." Old
  clients break if a server adds a field without that discipline; tests catch it.
- **(B)** Rule text: "v1 response bodies are open: a client ignores unknown keys (drops them
  before use). Record entries stay closed (they are the server tables, INVARIANT #1)." Servers
  may add fields freely; a client never acts on an unknown field.

### Q7 — `seen` under membership churn (crypto-spec § Integrity rule 4)

Rule 4 says `seen` lists "every device that has written in the space and is not revoked: at most
30". After users leave and others join, devices of removed users that were never revoked keep
counting, so `seen` (and `floors`) can exceed 30 entries over the life of a space. P2b-06 caps
neither beyond the padded-record bound (`limits.max_record_size`).

- **(A)** Rule text: "A writer lists in `seen` and `floors` only devices of users who are members
  in its applied state (at most 30); a removed user's devices drop out at the transition that
  removes them. Readers do not cap the count." Readers then cannot account for a removed user's
  tail writes after removal; P2b-04's uncapped reader rule and P2b-06's 31-device test hold.
- **(B)** Rule text: "`seen` and `floors` list every non-revoked device that has written in the
  space, members or not; the 30 figure is not a cap. The only bound is `limits.max_record_size`."
  Keeps full accounting; records grow with churn.

### Q8 — R2 rule 2: what "a chat by its verified use" means (spaces.md § `linked_chat`)

No signed object names a space's kind; only the server's `kind` does.

- **(A)** Rule text: "The named space is a chat by its verified use when the client has applied its
  genesis and holds no verified record in it of a `ledger`-only or `personal`-only kind, and uses it
  neither as a wallet nor as its personal space." A new chat with no message qualifies.
- **(B)** Rule text: "... when the client holds at least one verified `message` record in it."
  Positive proof, but every add is withheld until somebody has written in the chat.

### Q9 — R2 rule 6: the from-join re-write over a link that is not trusted

The inviter's next version is authored by the inviter, so writing it can turn an untrusted link into
a trusted one without anyone choosing that (a plain member points the link at another chat of the
admin; the admin's next invite adopts it). Written by an inviter who is not an admin of the chat, it
turns a trusted link into an untrusted one.

- **(A)** Rule text: "The inviting client writes it only when the link is trusted and the inviter is
  an admin of the chat; else it writes none and says that the joiner holds no chat link (W24)."
  Trust never rises or falls by an invite; a from-join member who later becomes admin does not
  revoke the chat until the link is re-written.
- **(B)** Rule text: "The inviting client always writes it when it is an admin of both spaces,
  trusted or not." The joiner always gets the link; an invite adopts an untrusted one.

### Q10 — R2: are role changes mirrored?

The old text mirrored "every wallet membership change"; the decision gives rules for adds and
removals only.

- **(A)** Rule text: "A promotion is mirrored like an add (rule 3: trusted link, target a member of
  the chat); a demotion like a removal (rule 4), never leaving the chat without an admin."
- **(B)** Rule text: "Role changes are not mirrored; chat roles are managed in the chat."

### Q11 — R4: may the restoring device confirm the pending pair?

A restoring device has no certificate yet, and "setup and change need a session of a certified
device". The spec text now states both as decided and does not say which covers the confirm.

- **(A)** Rule text: "The restoring device confirms after it has uploaded its certificate." No
  dependency on P2b-05d; a crash before that leaves the pending pair, which the next restore finds.
- **(B)** Rule text: "The confirm of a restore is allowed to the uncertified session that passed the
  pending check." Then P2b-05d's allow-list must include it.

### Q12 — T2 against "a lockout does not end escrow for good" (crypto-spec § Setup)

T2 refuses a check start that finds the counter at the cap. After a lockout the counter is at the cap,
and only a finished check of the active pair or a confirm resets it. So the check of step 2 of a new
setup is refused, no pair can be confirmed, and escrow is dead for good, against the rule that a
certified device may start a new setup.

- **(A)** Rule text: "A refusal at the cap deletes every `pepper` and sets the counter to
  `escrow.max_password_attempts − 1`; the refused start is not charged." A new setup has exactly one
  attempt, as today: its finished check takes the charge back and its confirm resets the counter; a
  wrong or abandoned one locks out again.
- **(B)** Rule text: "A check of a pending pair by the session that registered it is not charged and
  is answered also at the cap." The sentence "one wrong attempt deletes the new pending `pepper` too"
  goes. It needs the server to bind a pending pair to a session.

### Q13 — T4 against the purge of deleted rows (spaces.md § `linked_chat` rule 8)

A member deletes the `linked_chat` record and pushes it with the delete hint. The server sets
`deleted_at` and purges the row after 90 days (INVARIANT #10, sync-protocol § Deletion). A fresh
device then holds no `linked_chat` record, so by "a wallet with no `linked_chat` record at all has no
chat" the member's deletion has retired the link, silently.

- **(A)** Rule text: "A wallet admin's device that holds a trusted link and sees a winning version by
  an author who is not a wallet admin writes the next version naming that chat, when its user is an
  admin of both spaces." The row is live again, so nothing is purged; W24 clears. Residual, to record
  in EDGE-CASES: no such device syncs within 90 days.
- **(B)** Rule text: "Residual risk: after the purge of a non-admin's deletion, a fresh device treats
  the wallet as having no chat." No behaviour change; record it in EDGE-CASES.

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner

Created from review round 1 of the Phase 2b plan (finding F1, F2): the decisions split out of the
catalogue ticket. `blocked` on Q1–Q7. Settled points (account enumeration, key-directory answer,
media) are rules in P2b-05b / P2b-05c; the device-link relay rides the to-device inbox
(crypto-spec:131), so it is not a question.

### 2026-12-22 — Claude Opus 5.5 — Planner (review round 2)

Q7(A) reworded so readers never cap the count under either answer (N1); Q4(A) limits key upload
by an uncertified session to an account without a UMK and drops the devices list (N2); Q3 gains
the DSK-signed variant and names the signer in each option (N3); architecture.md (accepted
leakage, e.g. Q1 B) and configuration.md (limits) added to the allowed docs (N4).

### 2026-12-22 — Claude Opus 5.5 — Planner (autonomous decision)

No human answer on Q1–Q7. Analysts A and B and an independent judge (Sonnet 5.5) ran in
parallel; the orchestrator re-opened every decisive premise below. No option breaks an INVARIANT
or `vectors-v2.json`.

- **Q1 → A** (unanimous). B lets anyone who knows an email get its `user_id` at login start, then
  link it to a username through lookup, against "never searchable" (identity-and-auth.md:49-50,
  55-57). Spec must pin the canonical email form (NFKC, trim, lowercase) and say an email change
  re-registers OPAQUE with the password. Follow-up: `opaque.ts:24-34` takes a separate login client
  identity. Revisit if: a login-by-username flow is added.
- **Q2 → A** (judge A; Analyst A holds with caveats; Analyst B says B also holds). B hands the
  pepper to every TLS terminator or body-logging proxy; with a cloud-account compromise that is the
  brute-force pair crypto-spec.md:178-179 promises never exists outside the server. The sealed
  form carries the `0x02` version marker. Its vector goes into `vectors-v2.json` **before** the
  Phase 1b freeze (ROADMAP Phase 1b still has two open boxes), so no second vector file and no
  human ruling (QUESTIONS.md "Ephemeral-event vector") is needed. Revisit if: Phase 1b freezes first
  (then B, with escrow answers redacted from every log).
- **Q3 → B** (judge B, Analyst B; Analyst A preferred A′). A adds an HPKE-plus-signature encoding
  and vector for a feature the slice does not need, and a stranger's note is only as authentic as
  the first-use UMK the server supplies (identity-and-auth.md:63-65). B is reversible behind a
  capability. Spec drops "short optional note" (identity-and-auth.md:71-72). Revisit if: product
  wants request messages (then A′: UMK-signed, label disjoint from other UMK labels, cap in bytes).
- **Q4 → A** (unanimous). B deadlocks a fresh device: no UMK → no certificate → no session → no
  escrow check, blob or device-link inbox (crypto-spec.md:130, 176-178). Residuals EC-121, EC-122.
  Revisit if: login can carry a certificate.
- **Q5 → B** (judge B, Analyst B; Analyst A chose A). A adds a pending state, a 24 h purge task and
  a re-create path for offline clients; B is one insert-if-absent in the space partition
  (server.md:216) with `user_spaces` through the outbox (server.md:219-221), and a competing
  genesis already loses (sync-protocol.md:122). Analyst A's "push cannot be routed before `kind`
  exists" is false: the client picks `sync/*` or `messages/*` itself (server.md:58-60). Spec edits:
  server.md:58 drops "create" from `spaces/*`; rule 1 names the first genesis push. Residual EC-123.
  Revisit if: spaces need reserving or quota checks before a genesis can be built.
- **Q6 → B** (both analysts; judge chose A — dissent recorded). Under #27 a client acts only on
  declared, verified fields, so extra response keys gain a server nothing, while A makes every
  field addition on any compatible server break installed clients, and clients have no way to ask
  for a capability (identity-and-auth.md:18, 26 only advertise). Every object inside a ciphertext
  or signed object stays closed (P2b-04 item 1); clients parse responses with a stripping schema
  and never persist unknown keys. Revisit if: a server-added field is found steering a client.
- **Q7 → A** (judge A, Analyst B; Analyst A: "no as worded"). B lets a room admin with throwaway
  accounts grow `seen` until no record fits `max_record_size` (configuration.md:270), freezing the
  space for good, against the cap rationale at spaces.md:39-41. Analyst A's objection (a removed
  device drops out of `floors`, so a fresh client sees honest purged gaps as W5 for ever) is only
  partly true: a W5 caused by a device whose user is not a member clears to a badge
  (crypto-spec.md:306-310), and a gap above the floor is W5 (:329). Residual EC-124. Revisit if:
  readers need a removed user's tail writes accounted for.

Follow-ups for the Planner: `packages/crypto` OPAQUE login identity (Q1); sealed pepper + vector in
`vectors-v2.json` before the freeze (Q2); P2b-06 member-churn test for Q7.

### 2026-12-22 — Claude Sonnet 5.5 — Executor

Applied the recorded decisions Q1 A, Q2 A, Q3 B, Q4 A, Q5 B, Q6 B, Q7 A exactly.

- Q1: identity-and-auth § Login (client identity `login:<canonical email>`, `userId` only in login
  finish, fake response for an unknown email, email change re-registers); crypto-spec § Recovery-key
  escrow now names both identities (line 173 text).
- Q2: new `#### Pepper transport` in crypto-spec (`pepper_key`, `sealed_pepper` 73 bytes, AAD label
  `moneta:escrow-pepper:v2`, vector goes into `vectors-v2.json` before the freeze); version-marker
  table row added.
- Q3: identity-and-auth § Contacts: no note in v1.
- Q4: new `### Sessions without a device certificate` (allow-list, `device_not_registered`).
- Q5: new `### Before genesis` in sync-protocol; server.md role table drops "create" from `spaces/*`,
  rule 1 and the `Spaces` port name the first genesis push.
- Q6: new `### Response bodies` under § Errors.
- Q7: crypto-spec rule 4, rule 7 (`floors`), `seen` and `checkpoint` bullets.

Readings I made myself (not in the recorded decision): the sealed pepper is 73 bytes
(1 + 24 + 32 + 16); a client that cannot open it reports an invalid server answer and offers the
recovery key; `kind`/`parentSpaceId` query parameter names and `malformed_request` for a `kind`
that mismatches the role; "unknown email gets a fake OPAQUE response" in Q1; Q4 "no client decision
rests on the server-enforced allow-list".

`packages/crypto` follow-ups for the Planner: `opaque.ts` login client identity
`login:<canonical email>` with a separate credential identifier (Q1); `sealPepper` / `openPepper`
plus a vector in `vectors-v2.json` before the Phase 1b freeze (Q2); P2b-06 member-churn test (Q7).
Reviewer: check Q2 construction and sizes, and that Q7 rule 7 wording does not contradict rule 3.

### 2026-12-22 — Codex (gpt-6.3-astra) — Reviewer

CHANGES REQUESTED at `546901e`: (1) Q4 lets an uncertified key sign DPoP proofs, against INVARIANT
#12; (2) Q5 `parentSpaceId` is an unsigned hint, so a hostile server can make a wallet invitation
release another chat's keys (#27); (3) edge case, Q7 purge of a removed writer; (4) Q2 pepper setup
has no protected transport; (5) Q4 own-directory read reveals the device list; (6) nit, the
version-marker table is split.

### 2026-12-22 — Claude Opus 5.6 — Planner (autonomous decision)

Round of two analysts and a judge on the findings above and on two plan-3 questions. Premises
opened and checked by the orchestrator. Rule text to write:

- **R1 (finding 1, and 5): no choice possible, moved out.** Keeping DPoP before certification breaks
  #12 as written (`AGENTS.md` #12 "every DPoP proof"); a setup token without DPoP breaks #19 ("the
  request's DPoP key"). All three reports agree. The question is now ticket P2b-05d, blocked for the
  human. This ticket deletes `### Sessions without a device certificate` and any reference to it;
  nothing else here may depend on it.
- **R2 (finding 2) → B, corrected.** New ledger record kind `linked_chat`:
  `{ kind: "linked_chat", chatSpaceId }`, under `EK`, never `HK`. Rules for spaces.md § Spaces:
  1. A client takes the wallet → chat link only from the winning verified `linked_chat` record, never
     from the server's `parentSpaceId`, which stays a listing hint.
  2. The link is trusted only if its author is an `admin` in the wallet's applied state **and** in the
     named chat's applied state, and the named space is a chat by its verified use. (Whoever sets the
     link could then already add anyone to that chat, so it grants nothing new.)
  3. An add is mirrored only over a trusted link and only if every chat member is already a wallet
     member before the change; else the client warns, adds to the wallet only, and says so.
  4. A removal is always applied to every chat a held `linked_chat` names in which this client's user
     is admin, trusted or not; where it cannot, it warns that the removed user can still read the chat.
     A half-finished operation is retried at the next sync.
  5. Two live `linked_chat` records naming different chats: adds withheld with a warning, removals
     applied to both.
  6. The inviting client writes the next version of `linked_chat` under `EK_{e+1}` with a `from-join`
     invite, so the joiner can read it. Any admin of both spaces may rewrite an untrusted link.
     Premises: a from-join member cannot read genesis (`crypto-spec.md` "Records 1–2 are under
     `EK_{e+1}`", `spaces.md` § History visibility), so A withholds for ever once such a member is admin;
     `member_list` is parsed with exact keys (`keyring.ts:108`). A in the `epoch` record was rejected: it
     changes merged keyring code and a chat claiming a wallet proves nothing for the wallet. B as first
     written (`wallet_meta` field, equal member lists) was rejected: a member's rename would drop the
     field by LWW, and equality can never hold between the two pushes.
- **R3 (finding 3) → no rule change, edge case (EC-141).** The loss is visible (W5, unconfirmed
  balance). A lets a removed user and the server forge a high version below the kept floor; B rewrites
  authorship and can break #14. Q7 A stands. No stored format depends on it.
- **R4 (finding 4) → B, corrected.** The server draws `pepper`; it leaves the server only as the
  `sealed_pepper` already specified. Setup and password change: (1) the client registers the new escrow
  OPAQUE record; the server draws a pepper and keeps both as **pending** beside the active pair;
  (2) the client runs one escrow check against the pending record and opens `sealed_pepper`; (3) it
  builds and stores the cloud value; (4) it confirms, and the server replaces the active pair and
  deletes the old one. A pending pair does not expire; a newer setup replaces it. A restore checks the
  active record, then the pending one if there is one, both under the same cap of 10 wrong attempts,
  and confirms the pending pair if that is the one whose pepper opens the blob. Once the account has a
  UMK, setup and change need a session of a certified device. No new construction, label or cloud
  field. A was rejected: a second AEAD construction and vector for no gain, since the server stores the
  pepper either way. Premise: `createEscrow` draws the pepper client-side (`escrow.ts:112`).
- **Finding 6:** restore one continuous version-marker table.
- **S1 (plan-3 finding 4) → A.** crypto-spec § Envelope documents a third table,
  `push_refusals (space_id, record_id, version, author_device_id, reason, created_at)`, primary key on
  the first four, written in the same atomic partition write as the refused stub, purged with it, never
  returned by pull, holding only ids and an error code (#1, #22). sync-protocol § Push: a retry of a
  copy with such a row answers `refused_stub` and its stored `reason`; without one, `row` or `stub` by
  current state. B was rejected: if the first answer is lost and a higher version then arrives, the
  client reads the refusal as an LWW loss and the edit silently disappears.
- **S2 (plan-3 finding 6) → B.** server.md § Outbound requests: replace "Each call is logged with
  purpose, host and status only" by metrics (labels: purpose, matched allow-list entry, status class;
  never the real host) and no log line carrying them. #3 says "Logs may only contain" a closed list, so
  A (values encoded in the message) is a workaround. Whether #3 should allow operational fields is an
  open question for the human in `tasks/QUESTIONS.md`.

`max_diff_lines` 420 → 760: the branch already holds 370 lines and this round adds decisions text.
Revisit if: the human narrows #3, or prefers the link in the keyring.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Blocked on Q8, Q9, Q10 (R2 is ambiguous there) and Q11 (R4). Everything else of the decision round
is written; R2 is written as decided, with "open: P2b-05a Q8 / Q9 / Q10" at the three gaps.

- R1: deleted `### Sessions without a device certificate` (identity-and-auth), its only occurrence
  in `docs/`, `device_not_registered` included.
- R2: spaces.md § Spaces bullet and new § The wallet's chat (`linked_chat`) with rules 1–6, § Wallet
  payloads row, `txRef` wording; crypto-spec § Record kinds row and footnote ² (never `HK`),
  § Other keyring rules; sync-protocol § Listing spaces and § Before genesis (`parentSpaceId` is a
  hint); client-verification input row, W24 and one hostile-server test row. R3: no change.
- R4: crypto-spec § Recovery-key escrow (`pepper` drawn by the server, restore and change bullets),
  new `#### Setup, password change and restore` before § Pepper transport; server.md `Keys` port.
- Finding 6: the version-marker table is one table again.
- S1: `push_refusals` in crypto-spec § Envelope; sync-protocol § Push; server.md `Records` port and
  unique-key list.
- S2: server.md § Outbound requests (metrics, no log line). configuration.md does not mention it.

Own readings: "live" = winning verified copy is not a deletion (spaces.md); `linked_chat` is `EK`
for every version and re-write, which overrides the D18 re-write key class; `txRef` resolves against
the linked wallet, not a "parent" one; one code W24, a banner, for every unmirrored change; a retried
"copy" with a refusal row means the identical `nonce` (the existing idempotency term); `reason` is
`text`; a restore also tries the pending pair when the active check passes but its `pepper` does not
open the blob (from "the one whose `pepper` opens the blob"); the 10-attempt cap stays one counter
and the existing "deletes `pepper`" sentence is unchanged.

For the Planner / reviewer:

- R2 rule 4 as decided lets any wallet member name another chat of an admin in a `linked_chat`, and
  that admin's next removal from the wallet also removes the user there. Written as decided.
- `tasks/QUESTIONS.md` not touched: `develop` already holds newer entries (R1–S2, P2b-05d, #3).
- `packages/crypto` follow-ups: `opaque.ts` login client identity (Q1); `sealPepper` / `openPepper`
  and a vector in `vectors-v2.json` before the Phase 1b freeze (Q2); `createEscrow` takes the
  server's `pepper` instead of drawing it, as does the password change (R4, `escrow.ts`); P2b-06
  member-churn test (Q7). `linked_chat` needs no keyring change; its schema is P2b-08b.

### 2026-12-22 — Claude Opus 5.6 — Planner (clarification of the decision round)

Q8–Q11 are gaps in my own decision text, not new design choices, so I closed them without a second
analyst round. The reviewer should attack them as decisions.

- **Q8 → A.** B withholds every add until somebody writes a message, for no security: whoever makes a
  link trusted is already an admin of the named space.
- **Q9 → A.** B lets an invite adopt a link a plain member planted.
- **Q10 → A.** Keeps the behaviour the spec had (all membership changes mirrored).
- **Q11 → A.** Needs nothing from P2b-05d; a crash is recovered by the next restore.
- **Rule 4 changed.** As first decided, a plain member could plant a `linked_chat` naming another chat
  the admin runs, and the admin's next wallet removal would also remove the person from that chat.
  Over an untrusted link the client now asks instead of acting.

### 2026-12-22 — Claude Opus 5.6 — Planner (review round 3)

R4 gap found by the plan-3 review: when the shared attempt counter resets. Rule added: only a
successful check of the active pair or a confirm, never the registration of a pending pair, else a
session could clear the cap by starting a setup.

### 2026-12-22 — Claude Opus 5.6 — Planner (autonomous decision, after review of e3dce19)

Small decisions, taken alone: each finding has one repair that needs no new construction, and nothing
is stored yet. Rule text to write:

- **T1 (findings 1, 8): pairs have an id, and the cloud value names its pair.** The server draws a
  random `pairId` (uuid) for each escrow pair. The cloud value becomes
  `{ v: 2, pair_id, salt_e, escrow_blob }`; `pair_id` stays outside the blob, so no blob or AAD changes.
  A setup request carries `keepPairId`, the `pair_id` of the cloud value the client just read (or
  none). The server keeps the active pair and at most 3 pending pairs; a setup beyond that drops the
  oldest pending pair that is not `keepPairId`. A confirm names its pair: that pair becomes active and
  every pair created before it is deleted; a later pending pair stays. A confirm of a pair the server
  no longer holds is refused, and the client runs the setup again. A restore reads the cloud value
  first and checks **only** the pair it names, so a correct password never costs a wrong attempt; an
  unknown pair is reported and the recovery key offered. A certified device that can read the cloud
  value and finds that it names no pair the server holds, or a pending one, says so and offers the
  setup again (or confirms, if it holds the password's session). Residual, visible: several setups
  interleaved with crashes.
- **T2 (finding 4): an attempt is charged when it starts.** The server atomically adds 1 to the
  account's counter before it answers the check start; at the cap it refuses and deletes every
  `pepper`. An abandoned exchange stays charged. A finished check of the active pair, or a confirm,
  resets the counter to 0; a finished check of a pending pair only takes back its own charge. The
  number is `escrow.max_password_attempts` (default 10) everywhere; no text hard-codes 10 as fixed.
- **T3 (finding 2): closing checkpoint.** `seen` and `floors` stay limited to members (Q7 A). Before
  a device drops a removed user's devices, it keeps their evidence: right after it applies a
  transition that removes a user, the device writes one extra `checkpoint` record, with a new
  `record_id`, never updated afterwards, whose `seen` still lists the devices of the users that
  transition removes, at the highest `dev_seq` it holds. The remover always writes it; another device
  only if it holds a higher `dev_seq` for one of those devices than every closing checkpoint it holds.
  Its `floors` leave those devices out. Readers need nothing new: every held record's `seen` counts, so
  a withheld last write of a removed user shows as a gap (W5, a badge, rule 3). This is the one
  exception to "one `checkpoint` record per space". `seen` in it is bounded by the member cap before
  the removal plus the members after it. Residual: the badge after the 90-day purge of a removed
  user's superseded copies (family of EC-124).
- **T4 (finding 3): only a wallet admin's version retires or replaces the link.** A winning
  `linked_chat` version, deletion included, by an author who is not a wallet admin in the applied state
  does not retire or replace the link: a device that held a trusted link keeps using it for removals
  (rule 4) and shows W24. A device that never held it (fresh) cannot know the chat's name: it shows
  W24 on every removal, saying that the chat link was changed by a non-admin and the removed user may
  still read the chat, and lists as candidates the chats its user administers whose `parentSpaceId`
  hint names this wallet, for the user to pick; the hint never causes a removal by itself. A wallet
  with no `linked_chat` record at all has no chat. A deletion by a wallet admin retires the link.
- **T5 (finding 6).** "Has applied its genesis" also holds for a from-join member who has applied its
  verified admitting transition.
- **T6 (finding 7).** `linked_chat` is an exception in § Concurrent transitions: its re-write is
  always under `EK`, also where another record would go under `HK`. It holds only a space id, so
  INVARIANT #14 is not touched. Follow-up in `packages/crypto/src/write-rules.ts` (`rewriteTarget`).
- Q8–Q11 are now in `tasks/QUESTIONS.md` on `develop` (this branch does not touch that file).

Revisit if: a server-side escrow pair table proves too heavy (T1), or closing checkpoints pile up in a
space with many removals (T3).

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Blocked on Q12 (T2) and Q13 (T4). T1–T6 are written as decided, with "open: P2b-05a Q12 / Q13" at
the two places; the lockout sentence is left unchanged until Q12 is answered.

- T1: crypto-spec cloud value (`pair_id`), restore bullet, § Setup, password change and restore
  (rewritten), § JSON forms (`pairId`); server.md `Keys` port.
- T2: crypto-spec § Recovery-key escrow and § Setup; configuration.md `max_password_attempts`.
- T3: crypto-spec § Records `seen` bullet, checkpoint bullet, § Integrity rules 4, 6, 7;
  client-verification test row.
- T4: spaces.md § `linked_chat` rules 1, 4 and new rule 8; sync-protocol § Listing spaces;
  client-verification input row, W24, note under the catalogue, test row.
- T5: spaces.md rule 2. T6: crypto-spec § Concurrent transitions; spaces.md § History visibility.

Own readings:

- "At the cap" (T2): the start that finds the counter already at the cap is refused, so exactly
  `max_password_attempts` checks are answered.
- A non-admin's version "names no chat" (from "cannot know the chat's name"): rule 4's "name it and
  ask" stays only for a wallet admin's untrusted link, and rule 5 does not count such a version.
  Adds are not mirrored over a kept link: T4 keeps it for removals (and demotions, rule 6) only.
- The closing checkpoint is written "before any other write in that space" (from "before a device
  drops"). "Closing checkpoints it holds" are recognisable without a marker: a `checkpoint` whose
  `keyringHead` is at or after the removing transition and whose `seen` lists a removed device.
- "Holds the password's session" (T1) is written as in the decision; which answer tells a certified
  device the pairs the server holds is left to the catalogue (P2b-05b).

For the Planner / reviewer:

- T4 reads admin status in the applied state, so a link written by an admin who was later demoted or
  removed also counts as a non-admin's on a fresh device until an admin re-writes it (rule 7).
- A kept link (T4) lives outside `records_enc`, whose row is the non-admin's winner; a rebuild of the
  derived tables must not drop it (P5 client storage).
- `packages/crypto` follow-ups: `escrow.ts` cloud value gains `pairId` (T1); writer helper for the
  closing checkpoint's `seen` in `integrity.ts` (T3); `write-rules.ts` `rewriteTarget` keeps
  `linked_chat` under `EK` (T6). T2, T4, T5 need no `packages/crypto` change.

### 2026-12-22 — Claude Opus 5.6 — Planner (autonomous decision)

- **Q12 → A.** At the cap every `pepper` is deleted and the counter is set to cap − 1, so a new setup
  can be confirmed but one wrong attempt ends it. B leaves an unmetered check.
- **Q13 → A.** An admin's device re-writes a link that a non-admin deleted (or whose author was later
  demoted or removed), before the 90-day purge can hide it. B lets a member silently keep reading the
  chat. Rest: EC-185, accepted.
- The last trusted link a device held is kept across a rebuild of the derived tables.
- Revisit if: closing checkpoints pile up in a space with many removals.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Wrote Q12 (crypto-spec § Recovery-key escrow, § Setup, password change and restore), Q13 (spaces.md
§ `linked_chat` rule 8; client-verification test row) and the kept link (sync-protocol § Client
storage); removed the "open" markers.

Own readings: a new setup whose own check is the first start to find the counter at the cap is
refused too and run again; the kept link is the encrypted envelope of the trusted version in a
layer-1 table `held_links` (no decrypted data at rest, web included); the re-write is the next
version of the record whose winner is the non-admin's.

For the reviewer: a device that was offline while a wallet admin deleted the link, and then sees only
a later non-admin version, still holds the link and restores it.

### 2026-12-22 — Claude Sonnet 5.6 — Reviewer (round 3, f8a608e): APPROVE

Gate passed; vectors unchanged; all e3dce19 findings resolved. Edge cases and two wording fixes named.

### 2026-12-22 — Claude Opus 5.6 — Planner (small decisions, folded in after the APPROVE)

- The cap test is "at or above": a cap lowered below the counter must not allow unlimited checks.
- Only a check whose last message the server verified counts as finished.
- A redone closing checkpoint keeps the removed devices in `seen`.
- A device does not re-write a held chat link while a stub shows a newer version by a wallet admin.
- Accepted as edge cases: EC-200 (one escrow pair across two cloud stores), EC-201 (a second live link).
