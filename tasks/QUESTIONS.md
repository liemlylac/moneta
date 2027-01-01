# Open questions for the human

Questions that block tickets. Answer in chat (e.g. "Q3: B"). The answer is then written into the
spec or ticket it concerns, and the question is moved to **Answered** with the date. Each question
gives a recommendation; "OK" means accept it.

**Who decides (human, 2026-12-22).** Technical questions are not asked: research existing projects
online, choose, and record the choice under **Decided without the human** (`docs/ai-workflow.md`
§ Autonomous decisions). Only business questions (what the product allows or means to a user, e.g. a
negative budget) are asked. Small technical choices are made at once, without an agent review.

**Extended (human, 2026-12-30).** Claude also decides security questions, weighed ones and diff size limits included, and records them
below. Only business questions are asked. On a security question Claude first gets the view of ChatGPT (through Codex, read-only) and
records both views.

## Open

### Phase 5 external prerequisites — 2026-12-22

These are provisioning and scheduling dependencies. They require no change to the approved security rules.

- P5-39, P5-41 and P5-43 stay blocked until their respective offline npm and native artifacts are staged. Release one lockfile writer at a time, including P5-01 and P5-17 and any P2b, P3 or P4 dependency updates. Recheck the merged lock before releasing the next writer.
- P5-69 needs the as-yet unticketed v2 Phase 3 slice handlers and stack. Add the real IDs for 3c including SSO and escrow, 3d including handles and contacts, 3e, 3f including outbox, required realtime and replay controls, and 3j when planned. Require working local TLS discovery and a test issuer. P3-29 and P3-38 cover discovery and storage only. P3-01 through P3-15 were superseded.

### Online exchange rates — 2026-12-22 — business, deferred until after the demo

The human decided that a rate may not differ too much from the online reference. Still to ask when
that feature starts: the largest allowed difference, and whether the app refuses or only warns.

### Reviews of high-risk tickets while Codex has no quota — 2026-12-24 — decided by the human

A fresh Claude agent that did not write the code may review a `risk: high` ticket written by Claude; the orchestrator still
checks before the merge, and the review says "stand-in, same vendor". Temporary: back to a different vendor once Codex has
quota again (2026-12-29).

### P5-44, random numbers on mobile — 2026-12-27 — weighed, waits for Claude agents

React Native has no `crypto.getRandomValues`, which `@moneta/crypto` needs to make keys. Until this is decided the mobile app throws
instead of making a key.

- **(A) `react-native-get-random-values`** (MIT). Version 2.1.0 falls back to `Math.random` in the old remote debugger, so it needs a
  guard that refuses that mode.
- **(B) `expo-crypto`** (MIT), only to install the platform source. ESLint bans it today under INVARIANT #2, so the rule needs an
  exception.

## Decided without the human

Decisions the orchestrator made with `docs/ai-workflow.md` § Autonomous decisions because no answer
came. Each names its ticket Log entry. Overrule any of them in chat (e.g. "P1b-27 OQ2: B").

### P5-101, scope of the snapshot signer rule — 2026-12-31 — small

- **Q1:** the position helper is exported from the package root; the export-list test may name it.
- **Q2:** `buildSnapshotUpdate` takes the verified admission as an argument. Once the epoch advances, neither the view nor the payload
  names the admitting inviter, so the old signature could not apply the signer rule of `docs/spaces.md`. Codex recommended the same.

### P5-35 contract questions — 2027-01-02 — security, both views

- **ChatGPT:** option A for all three, with limits: a stub alone is evidence of a copy, never a balance-changing winner; repair
  takes verified admission, id, version, cut and config; a from-join inviter computes only from a confirmed own view.
- **Claude:** agrees. Deriving a second winner inside balances could disagree with the views; giving inviters more sealed
  balances would disclose more history. The cost: a from-join member's balance can stay unconfirmed until a full-history admin
  acts.
- **Decided:** A for all three. Spec `P5-104`, code `P5-105` to `P5-109`, then `P5-35`.

### P5-33 Q1, a withdrawal that is itself refused — 2026-12-30 — security, both views

- **Case:** admin A withdraws a refused transition at version 2; admin B rotates first, so the server refuses the withdrawal too. No later
  version is allowed, and honest readers keep W5.
- **ChatGPT:** in the ticket it first chose to stop there. Asked about the server side, it rejects a late accept: the server cannot tell a
  withdrawal from an ordinary version 2, so data under a key a removed member holds could pass. Clearing W5 from stubs hides
  withholding. It proposes later signed withdrawal versions, one per newly applied epoch.
- **Claude:** leaned to the late accept. Withdrawn: an honest device that redoes an ordinary record in the same race would leak it too.
- **Decided:** later withdrawal versions, spec P5-102, code P5-103. Until then the client stops at version 2 with W12 (P5-33).

### P5-98 (EC-365), two users with one device id — 2026-12-30 — security, both views

- **ChatGPT:** derive the id from server, user and device key, checked by every client. A key alone does not bind the owner; trying several
  certificates leaves chains and floors ambiguous; uniqueness on the server is a promise clients cannot check.
- **Claude:** first leaned to trying the certificate whose key verifies; agrees that floors, chains and tie-breaks use the bare id.
- **Decided: derive it.** No users exist, so it costs only code and fixtures. The frozen vectors stay valid because the check is at admission.

### P5-95, the guard after a refused winner — 2026-12-30 — security, both views, decision kept

- **ChatGPT:** never lower the guard; show the older copy as provisional until someone writes a version above the guard.
- **Claude:** a client that never saw the refused version 2 writes an honest version 2. With a guard that stays, clients that saw the
  refused one reject it for ever, so honest clients differ and an edit is lost. The lowered guard is the highest copy still valid, so
  a replay below it is still refused, and the refused copy stays refused.
- **Decided: keep the lowered guard.** Accepted from ChatGPT: a client that kept version 1 can show more than a fresh one that only gets
  a stub. Revisit if: a refused copy can become valid again.

### P5-29 — 2026-12-30 — small, decided by the orchestrator alone

- **Diff size limit → raised from 400 to 1050.** `queue.ts` is one unit of 399 lines, reviewed with its 512 lines of tests; a split would
  leave half a queue that cannot be tested.

### P5-95 — 2026-12-29 — small, decided by the orchestrator alone

- **The winning copy is refused later (its device was revoked, or it borrowed a keyring id) → the guard moves back to the highest
  copy still accepted,** instead of leaving the record empty. A fresh client already ends there, so all clients agree and no data
  is lost. Only a signed revocation or keyring change can cause it; every other lowering stays forbidden. Revisit if: a server
  alone can make a client refuse a copy it had accepted.

### P5-28 — 2026-12-29 — small, decided by the orchestrator alone

- **Where accepted device certificates are kept → a storage port that the client session supplies,** saved before use and verified again
  when read. The database adapter comes with P5-58. Revisit if: they must commit together with the records.

### P1b-39 — 2026-12-29 — small, decided by the orchestrator alone

- **History of a revoked device after a key rotation → a history-only certificate** under the new master key that contains the revocation,
  so a server cannot withhold one without the other. New label; code is a later crypto ticket. Revisit if: directory answers get too large.
- **Several revocations of one device → the strictest cutoff wins;** a cutoff is never raised. Revisit if: users often revoke by mistake.
- **A revocation the user disputes → never re-signed; the device enrols again** with a new key. New contacts do not see its old history
  until the user confirms a cutoff. Revisit if: the lost history matters to users.
- **A revocation only a second device holds → that device links again and the user confirms it.** Rotate again if a certificate without
  the limit was already published.

### P5-55 — 2026-12-29 — small, decided by the orchestrator alone

- **Both SAS confirmations → each user confirms on their own device,** as crypto-spec § SAS and QR says: a match proves both keys, no
  extra round. Revisit if: users need to see that the other side cancelled.
- **A contact deleted and added again (EC-304) → P5-55 keeps the current, stricter rule;** P5-92 fixes it. Until then sharing with that
  person stays blocked with W1b.

### P5-29, devices in the closing checkpoint — 2026-12-30 — answered by the human

- **(A) List every device of the removed user, revoked ones included.** No new stored state; an extra badge may show. Replaces the
  approved rule that left out devices revoked before the removal. Changes P5-29 and requirement 3 of P5-89.

### P5-83 — 2026-12-30 — small, decided by the orchestrator alone

- **A key rotation lost by a crash right after the repin → derived again from held evidence.** A held rotation into the currently
  trusted pin counts, because the pinned key signed it. No new `TrustStore` field; the worst case is one extra key rotation.
  Revisit if: these extra rotations become frequent.
- **Diff size limits → raised by the human** for P5-83 (1160), P1b-38 (900) and P5-87 (1060).

### P5-43 — 2026-12-27 — small, decided by the orchestrator alone

- **Expo setup → the blank TypeScript template's shape on SDK 58,** packages installed by the orchestrator.
- **Random number source → moved out to P5-44,** because the shell makes no key.
- **`apps/mobile/metro.config.ts` → added to `allowed_paths`,** Metro cannot resolve the workspace sources without it.

### P5-83 — 2026-12-26 — small, decided by the orchestrator alone

- **Which key rotations force a new epoch → only those the directory code already trusts,** exposed as one more result field.
- **An uncovered role change → written again with a rotation,** as the spec says.
- **The batch of an obligation → named by its signed `epoch` record,** so it is found again after a resync.

### P1b-45, P5-27, P5-29, P5-48 — 2026-12-26 — proposed by the orchestrator, approved by the human

Compared with Actual Budget, Anytype, Keybase, Matrix (MSC4147) and Bitcoin Core before the approval.

- **P1b-45, id collision → narrowed (A).** A later version follows its own device's version 1, else an ordinary readable one, else
  `W10` as today. Added by the orchestrator alone: an accepted keyring record keeps its id against an ordinary decoy
  (`apply-records.ts`), as an existing test demands. Revisit if: a new record format is made anyway; then sign the hash of the preceding copy, as Anytype does.
- **P5-27, stale rows and publication → (B), (B).** Stale rows come from the signed evidence alone; the store refuses a view with an
  older revision. Work split into P5-90 and P5-91.
- **P5-29, closing checkpoint → (A), the queue owns it** and blocks other writes until it is committed.
- **P5-48, unknown author → the `epoch` records name the users to ask,** those who left included. No new endpoint. Needs P1b-46;
  the spec text for all four is P5-89.

### P5-51 — 2026-12-29 — small, decided by the orchestrator alone

- **Old sign-in attempt that ends late → `adoptSession` takes an optional freshness check** and runs it right before it replaces the
  session, so only the newest attempt is saved. Other callers do not change.
- **Redirect URI with a query → refused by the client,** although the protocol permits it. Revisit if: a client needs one.

### P5-83 — 2026-12-29 — small, decided by the orchestrator alone

- **Which transition closes an obligation → one signed by this very device,** whose id the caller passes, with the stored batch id
  and a later epoch. Another admin's transition with the same id must not close it. Revisit if: devices of one user share obligations.

### P3-41 — 2026-12-29 — small, decided by the orchestrator alone

- **Outbound scope → (A), `outbound/allowlist.ts` and `outbound/client.ts` join the ticket's paths,** only for the new purpose; its
  path comes from the configured DSN. INVARIANT #26 needs the real client. Revisit if: the change touches another purpose.

### P1b-46 — 2026-12-26 — small, decided by the orchestrator alone

- **Inner-record parser → narrowed (A), moved to an internal module** (`record-inner.ts`) that `index.ts` does not export, so one
  parser serves both readers and no client can parse an unverified record. Revisit if: another package needs the parser.

### P5-29 — 2026-12-26 — small, decided by the orchestrator alone

- **Missing device counter → (A), the queue refuses to sign.** A zero counter row is the explicit "never written here" marker
  and the session provisions it (P5-58, requirement 12), so a lost counter can never lead to a reused `dev_seq`. Revisit if:
  a storage ticket adds a continuity check for the whole store.

### P3-34 — 2026-12-24 — small, decided by the orchestrator alone

The ticket was older than the spec; each choice follows the newer spec text.

- **Q1, Q3, Q5, Q6 → (A).** Up to 3 pending escrow pairs; mailboxes per device or link offer; one write for the first key
  upload and for a rotation; media found by object id through a lookup. Revisit if: reserving an upload is too slow.
- **Q2 → (B), an attempt charge has an id,** so a late refund never gives a password guesser one more attempt.
- **Q4 → (A), cross-signatures never reach the server,** or it would learn who verified whom.

### P2b-05c, P3-33 and Phase 5 tickets — 2026-12-23 — small, decided by the orchestrator alone

- **P2b-05c, who creates a contact → only the user.** The contact is saved when the user sends or accepts a
  request. The server's "accepted" is only shown as a status. Revisit if: users find a waiting contact confusing.
- **P2b-05c, deleting an attached file → only when the user confirms it.** The app never deletes a published
  file by itself, because an offline device may still use it. Revisit if: users expect a deleted transaction to
  free its attachment space.
- **P2b-05c, server calls to S3 → a new outbound purpose `object_storage`.** The configured host is allowed
  automatically.
- **P3-33, deleted account → sessions are disabled, not revoked,** because the deletion can be cancelled.
- **P3-33, unknown refresh token → counts as reuse.** The device key is checked before, so only the device
  itself can end its own session this way.
- **P5-19, P5-25, P5-26 and P5-46 → raise `max_diff_lines`** (1600, 1000, 600, 1000). The excess is mostly tests.
- **P5-87, a non-admin deletes the wallet's chat link → a new device warns only when the server lists a chat
  for that wallet.** A warning at every unknown deletion would appear all the time. Revisit if: a server hides
  the hint in practice.
- **P5-36, where the local table of revocations gets the admitting key → in the first table definition (A).**
  Nothing is released, so no migration is needed. The line limit goes to 1250. Revisit if: P5-19 merges with
  another contract.

### P5-19, P5-34, P2b-05c and P3-35b — 2026-12-23 — small, decided by the orchestrator alone

- **P5-19, leaving W1b after a conflict → B, without a new stored form.** The newest key the user verified by
  SAS or QR (a `cross_sign`) is the starting point; key changes that do not descend from it no longer block.
  With A a thief holding the old key could block the contact again and again. Revisit if: a verified key can
  itself be proven stolen without a rotation.
- **P5-34 Q1, what ties a repaired snapshot to the admission → B.** Every version names the admitting epoch
  record, the member and `historyFrom`. No change to the signed transition.
- **P5-34 Q2, format of a sealed balance → B.** `balanceSealVersion: 2` in the signed payload and in the HPKE
  `info`.
- **P5-34 Q3, a hidden change that becomes visible again → B, short list.** The snapshot lists only the later
  records that can come back; while one of them has changed, the member's balance shows as unconfirmed until an
  admin's app repairs it. With A every ordinary edit would do that. Revisit if: the list outgrows a record.
- **P5-19, a held revocation after the key was replaced by hand → A.** The app stores which key signed each
  revocation and checks it again at every start.
- **P2b-05c Q1, media download → B.** Any certified session that knows the object id gets the ciphertext; the
  server is not told which space a file belongs to. Revisit if: download abuse shows up.
- **P2b-05c Q2, UnifiedPush → A.** Always through a Moneta push gateway, so the server calls one fixed path.
- **P2b-05c Q3, invite link → B.** The app shows and checks the inviter first; confirming uses up the token and
  sends the contact request in one step.
- **P2b-05c Q4, who is typing → A.** The name is shown only when the device certificate matches; it stays a
  hint, because members share the key.
- **P3-35b, space creation without genesis → kept as an internal storage step.** The push endpoint must
  always pass the genesis. Keyring and role checks belong to 3f.

### P2b-11 and P5-21, diff size — 2026-12-23 — small, decided by the orchestrator alone

- **P2b-11 and P5-21 → raise `max_diff_lines` (580 and 700) instead of splitting the tickets.** The excess is
  tests. Revisit if: a reviewer finds the diff too large.

### P5-34, late and competing hidden writes — 2026-12-23 — small, decided by the orchestrator alone

- **P5-34 → a repaired snapshot, no new signed form.** An admin client writes a new version of the same
  opening snapshot; its signed `seen` is the cut. Until then the new member's balance is marked
  unconfirmed. The listed options needed a close protocol or new signed forms. Revisit if: repairs are
  frequent.

### P5-34 — 2026-12-23 — weighed, two analysts and a judge

- **P5-34, balance of a member who joined later → versioned snapshots.** An admin's app rewrites the opening
  balance whenever older, hidden transactions change; until then the member sees the balance marked
  unconfirmed. Replaces separate balance adjustments, which cannot be repaired once an old value is gone.
  Only room admins may write it. Revisit if: wallets often have no admin online for days.

### P5-19 — 2026-12-23 — weighed, two analysts and a judge

- **P5-19, revocations first seen after a key rotation → B, amended.** Only the current master key may
  revoke or certify once it has replaced a possibly stolen one; revocations accepted earlier stay. With A
  a thief could void a good device's whole history for ever. What the rotating client re-signs is P1b-39.
  Revisit if: P1b-39 finds a reader that needs an old-key revocation.

### P2b-05b, P5-18, P5-21 and P5-31 — 2026-12-23 — small, decided by the orchestrator alone

- **P2b-05b Q1, first device-link message → B.** Addressed by the QR's public key within one account; the
  first session to claim it is bound to it. No QR change. Revisit if: offers need to cross accounts.
- **P2b-05b Q2, SAS and QR messages → A.** Sealed and signed like every inbox message; format in P1b-38.
  Revisit if: a SAS message cannot fit the inbox size cap.
- **P2b-05b Q3, `hide_email_in_use` without email verification → A.** The server refuses that
  combination at startup, so the privacy promise stays true. Revisit if: self-hosters without mail
  need hidden sign-up.
- **P5-18, ciphertext limit → A.** 65536 may be lowered, never raised; tests use valid padded lengths.
- **P5-21 Q1, deletion with a payload → fixed in `packages/crypto`** (P1b-37), as crypto-spec already says,
  instead of a replay hook.
- **P5-21 Q2, fresh `all` joiner → A.** Admission is checked like a `from-join` one, then the full replay
  must agree before any key or state is published.
- **P5-31, unknown refusal reason → A.** A stored stub is never sent again, whatever its reason.
- **P5-22, deletion of an unknown kind → A.** It hides the record by id and changes nothing else; waiting
  for the kind would never end after a purge.
- **P2b-05b Q4, browser SSO → A.** The start call carries the DPoP thumbprint (as `dpop_jkt` in RFC 9449);
  possession is proven at the exchange.
- **P2b-05b Q5, password change → A.** Needs the current password again and signs out every other session.
  Revisit if: signing out the other devices annoys users.

### P4-03 — 2026-12-22 — small, decided by the orchestrator alone

- **P4-03, atomic vault writes → A.** Both existing stores gain guarded vault operations that check the
  generation, the pickle revision and the wrapped key in one transaction, instead of a second,
  vault-only store contract. No stored format changes.

### P3-24 and P3-31 — 2026-12-22 — small, decided by the orchestrator alone

- **P3-24, ownership check → B.** Enforced for every controller in role-based bootstrap, which
  production must use; `createApp` without a role selection still accepts undecorated test fixtures.
  Keeps existing tests unchanged.
- **P3-24, `generic` prefixes → A.** An explicit list, so a forgotten prefix fails startup.
- **P3-31, `EmailHash` → B.** Canonical unpadded base64url, the form the spec uses for hash bytes in JSON.
- **P3-31, outbox → B.** Ids carry the source partition, `ack(id)` needs no lease token (delivery is
  idempotent), and `purgeProcessed` takes a partition (INVARIANT #22).

### P3-23 and P3-26 — 2026-12-22 — small, decided by the orchestrator alone

- **P3-23, default request-error logger → A.** The same ticket moves it to `logEvent`, so no second
  logging path stays open; it may change the log assertions of `errors.test.ts`.
- **P3-26, CIDR parser → A.** `ipaddr.js` 2.5.0 (MIT) becomes a direct dependency of `apps/api`.
- **P3-26, final root dot → B.** Refused in entries and request hosts: one spelling per host.
- **P3-26, 6to4 → A.** `2002::/16` is blocked by default; a purpose can still allow it by CIDR.
- **P3-26, vendor endpoints → A.** All five checked against vendor sources; listed in the ticket.

### Client questions of plan-5 — 2026-12-22 — small, decided by the orchestrator alone

- **P5-32, signed offline retries → A.** Never rewrite a sealed chain link; re-encrypt only unsealed
  intent. Send the signed copy unchanged, also when it is stale, until it is receipted as a row or a
  stub; after a refusal, redo with a new version under the applied epoch. Keeps the signed chain and the
  existing idempotency; B needs an exception to Integrity rule 8 and can hold a copy for ever.
  Revisit if: writer blocks make stale copies pile up.
- **P5-34, opening balance → A.** Only the admitting inviter's signed snapshot counts, taken from the
  verified state just before the admitting transition; visible writes of the admission epoch are applied
  once. Conflicting snapshots leave the balance marked unconfirmed. B needs purged values.
  Revisit if: concurrent edits at admission give wrong balances in tests.
- **P5-83, retired device → A.** An admin's client that sees the revocation starts the new epoch, as for
  `compromised`. One rule for both reasons. Revisit if: EC-160 (extra epochs) becomes costly.
- **P5-85, purge floors in replay → A.** Only checkpoints under applied keys. The fault is a visible W5
  on a fresh device; B lets an unapplied `epoch` record introduce floors. Revisit if: W5 shows up in
  normal use.
- **P5-18, record size → B.** 64 KiB is a protocol ceiling, like `MAX_PUSH_RECORDS`; a server may only
  lower it (P3-48). Smaller than publishing the limit in discovery (A), which can still be added.
  Revisit if: a record needs more than 64 KiB.
- **Purge floor sentence → yes.** `crypto-spec.md` § Epoch transitions states that a transition relying on
  a purge floor is never judged invalid (P1b-36 implements it; P5-32 writes the sentence).

### P5-14 — 2026-12-22 (small)

- Copies held back until their predecessor or history arrives get their own `deferred` field in
  `SpaceData`, apart from winners and evidence: the cursor moves past them, so they must be stored.
- `LocalStore` has no wipe: logout deletes the whole database (P5-40). Revisit if: an adapter cannot.

### P1b-36, P3-31, P3-48 — 2026-12-22 (small)

- **P1b-36 Q2 → A.** A transition that needed a purge floor and fails validation stays pending, never
  invalid. Only a room admin can cause it, and it is visible. Revisit if: honest transitions get stuck.
- **P3-31, finding pending outbox entries.** The port lists partitions with pending entries for the
  background sweep, so a lost queue notification only delays an update.
- **P3-48, S3 example → A.** The example config names both S3 credentials (the secret as a file path).

### Config gaps — 2026-12-22 (tickets P3-18, P3-19b; built by P3-48)

Researched in Synapse, Matrix Authentication Service (MAS) and synapse-s3-storage-provider.

- **SSO endpoints with `discover: false`:** `authorization_endpoint`, `token_endpoint`, `jwks_uri`, as
  built. Synapse uses the same names and needs `jwks_uri` when the `openid` scope is used, which
  Moneta always needs: it validates the ID token (INVARIANT #19). No `userinfo_endpoint`.
- **`usernames.reserved`:** a name, or a pattern where `*` matches any run of characters. MAS has
  separate literal, prefix, suffix, substring and regex lists; `*` covers the first four in one list
  and cannot cause a slow regular expression. Revisit if: an operator needs a real regex.
- **`media.s3` credentials:** both required. synapse-s3-storage-provider lets them be omitted because
  its SDK can find them elsewhere (environment, instance role); INVARIANT #25 forbids settings from
  the environment. Revisit if: instance roles are supported by an explicit config key.

### P3-17 — 2026-12-22 (Log entry on `task/P3-17-config-core`)

- **→ A.** `max_diff_lines` 600 → 1 400: ~530 source lines in eight modules, the rest required tests.
- `server_name` refuses IPv6 literals (crypto cannot verify such an identity).

### P2b-05a review round and plan-3 — 2026-12-22 (Log entry on `task/P2b-05a-spec-api-decisions`)

- **R2 → B, corrected.** The wallet names its chat in a signed `linked_chat` record, trusted only from
  an admin of both spaces; the server's `parentSpaceId` is a hint. A is unreadable to from-join members.
- **R3 → edge case EC-141.** Keeping floors of removed users would let one forge versions with the
  server's help; the loss it fixes is visible.
- **R4 → B, corrected.** The server draws the pepper and sends it sealed; active and pending pairs make
  a password change crash-safe. A adds a second construction for no gain.
- **S1 → A.** A `push_refusals` table keeps the refusal reason. B can lose an edit silently.
- **S2 → B.** Outbound calls are counted in metrics, not logged (#3 as written).
- **R5** is recorded in P2b-05d and waits for its answer.
- **Q8 → A.** A linked space counts as a chat when its genesis is applied and it holds no ledger or
  personal record; B withholds every add until somebody writes. **Q9 → A.** An invite never makes a
  link trusted. **Q10 → A.** Role changes are mirrored. **Q11 → A.** A restore confirms its pair after
  the device certificate is uploaded.
- **T1, escrow setup interrupted twice.** Pairs get an id and the cloud value names its pair; the
  server keeps up to 3 pending pairs, never dropping the one the cloud value names.
- **T2, wrong attempts.** Charged when a check starts, so an abandoned exchange counts.
- **T3, last writes of a removed user.** One closing `checkpoint` per removal keeps the evidence that
  lets a fresh device notice a withheld transaction.
- **T4, who may retire a wallet's chat link.** Only a wallet admin; anyone else's change is ignored for
  removals and warned about (W24).
- **Q12 → A.** At the cap every pepper is deleted and the counter is set to cap − 1, so a new setup can
  be confirmed but one wrong attempt ends it. B leaves an unmetered check.
- **Q13 → A.** An admin's device re-writes a link that a non-admin deleted, before the 90-day purge
  can hide it. B lets a member silently keep reading the chat. Rest: EC-185.
- Revisit if: closing checkpoints pile up in a space with many removals.

### plan-3 — 2026-12-22 (Log entries "Planner (review round 1)" on `task/plan-3a-3b-keystore-web`)

Orchestrator decisions after the plan review of tickets P3-16 … P3-38 and P4-01 … P4-04.

- **D1 → drop Sentry from P3-23.** Sentry sends HTTP outside the outbound client (INVARIANT #26).
  P3-23 is logger only; P3-40 specs an `error_reporting` outbound purpose (`docs/server.md`,
  `docs/configuration.md`), P3-41 wires a Sentry-compatible client through `OutboundClient` with a
  custom transport. Revisit if: INVARIANT #26 gets an exception for error reporting, or the
  project decides not to ship error reporting at all.
- **D2 → request id is never logged.** The log allow-list of INVARIANT #3 stays closed; P3-25 keeps
  the id as a response header and a request-scoped value only; P3-40 fixes the "into logs" wording
  of `request_id_header`. Revisit if: INVARIANT #3 gains a request-id field.
- **D3 → Redis follows `docs/configuration.md`.** `path` overrides `host`/`port`, and
  `cluster_nodes` replaces `host`; none of these combinations is an error (P3-19). Revisit if: the
  spec is changed to make them exclusive.
- **D4 → no `localhost` / IP-literal ban on `server_name`.** Not in the spec (P3-17). Revisit if:
  the public instance should refuse such names at startup.
- **D5 → the 8 defaulted ambiguities stand as the planner's defaults** (each is now a "Decisions"
  note in its ticket; DoR needs no open question on a `todo` ticket):
  1. P3-16 health path `/_moneta/health`, not `/_moneta/client/v1/health`. Revisit if: a load
     balancer needs the versioned prefix, or Phase 2b names a health route.
  2. P3-17 `server_name` nested under `server:` (as `configuration.md`), not top level (as
     `server.md`). Revisit if: the human wants the flat form.
  3. P3-18 `escrow.max_password_attempts` (table), not `max_pin_attempts` (docs example); the old
     name is rejected. Revisit if: the PIN name is wanted (contradicts Q6).
  4. P3-19 test driver literal `memory`, not `in-memory`. Revisit if: the other spelling is chosen
     across the docs.
  5. P3-22 `old_signing_keys` are loaded but not published until Phase 11. Revisit if: retired
     keys must appear in discovery earlier.
  6. P3-29 `Access-Control-Allow-Origin: *` on the discovery route only. Revisit if: discovery
     should be limited to `cors.allowed_origins`.
  7. P4-02 HWK wrap blob `0x02 ‖ iv ‖ ct`, AAD `moneta:hwk:v2`, not specified in `crypto-spec.md`.
     Revisit if: the format must be in the spec before `keystore-expo`.
  8. P4-03 `pickle_key` generation injected as `randomKey` (the app passes `generateSpaceKey`).
     Revisit if: a dedicated `generatePickleKey()` is wanted in `packages/crypto`.
- **D6 → `eslint.config.js` in P3-16** (`allow_protected`, `human_review: required`): Nest classes
  need `@typescript-eslint/no-extraneous-class` with `allowWithDecorator: true` under `apps/api/**`.
  P3-28 keeps the `parseFloat` ban (INVARIANT #6) in its new `no-restricted-globals` block, with
  a test. Revisit if: `apps/api` moves off decorators.
- **D7 → one owner per injection.** P3-20 owns `ConfigModule` / `CONFIG`; P3-22 the
  `ServerKeyModule`; P3-31 `StorageModule` / `STORAGE` and `createStorage(config, { roles, mayMigrate })`;
  P3-32 creates the storage at boot and registers the `server_name` lock in `startupChecks`;
  P3-37 runs migrations inside the postgres factory; P3-30 owns the module composition list.
  Workspace dependencies `@moneta/crypto`, `@moneta/schema`, `@moneta/observability` are declared
  in P3-16, `@moneta/protocol` in P3-39. Revisit if: a DI container other than Nest modules is used.
- **D8 → P4-03 may edit `packages/crypto/src/index.ts`** to export `pickle` / `unpickle` (tier A,
  human review; trivial merge order with P3-21). Revisit if: a crypto-wide export review is wanted
  first.
- **D9 → Postgres tests run as `test:pg`.** A separate vitest project and CI job (P3-36); the
  default `pnpm test` and every ticket gate need no database. Revisit if: Postgres becomes
  available to every gate run.
- **Splits and extras (planner).** P3-19 split into P3-19 + P3-19b, P3-37 into P3-37 + P3-37b;
  new P3-39 (protocol dependency), P3-40 / P3-41 (error reporting), P3-42 (protocol constants,
  drift test). The ROADMAP box 3a is ticked by P3-45
  and 3b by P3-38b only. Revisit if: the
  ordering of the group's last ticket changes.

### plan-3 round 2 — 2026-12-22 (Log entries "Planner (review round 2)" on `task/plan-3a-3b-keystore-web-fix2`)

Orchestrator decisions on the second plan review (13 findings).

- **Proxy.** The server resolves and validates the destination itself and sends `CONNECT` to that
  address; TLS keeps the host name (P3-27).
- **Record order.** Full `(version, author_device_id)` last-write-wins, exact retry by nonce,
  version-1 and same-device conflicts refused; one atomic space commit for records, transition and
  outbox; `push_refusals` keeps a refusal stable (P3-35, P3-35b, P3-36, P3-38, P3-38b).
- **Vault.** Saves are conditional on a revision (P4-03, P4-05). Logout wipes device keys too (P4-02).
- **Logs.** Constant messages, error class and code only; no access or outbound log line, metrics
  instead (P3-23, P3-27, P3-41, P3-43). Revisit if: INVARIANT #3 is widened (open question on
  `develop`).
- **Boot diagnostic.** A `ConfigError` (dotted key paths, never values) is still written to stderr
  before the server starts (P3-30). Revisit if: #3 is meant to cover command-line diagnostics too.
- **Unversioned routes.** Specified by P2b-15b; provisional until Phase 2b ends.
- **Config caps.** Only the keys P2b-05b changes wait for it (P3-45), not all of P3-18 / P3-19,
  because P2b-05b is blocked behind the human question P2b-05d. Revisit if: the whole config
  sections should wait.

### P2b-05a — 2026-12-22 (Log entry "Planner (autonomous decision)" on `develop`)

- **Q1 → A.** OPAQUE login client identity `login:<canonical email>`; `userId` only in login finish.
  B makes login start an email → `user_id` → username oracle.
- **Q2 → A.** Pepper sealed under `HKDF(session_key, "moneta:escrow-pepper:v2")`, `0x02` marker;
  vector in `vectors-v2.json` before the Phase 1b freeze. B exposes it to TLS terminators and logs.
- **Q3 → B.** No contact-request note in v1; A′ (UMK-signed) behind a capability later.
- **Q4 → A.** Withdrawn after review: it breaks INVARIANT #12. Now P2b-05d, open.
- **Q5 → B.** No `POST spaces`; the first accepted genesis push creates the space.
- **Q6 → B.** Open response bodies (unknown keys stripped, never persisted); signed and encrypted
  objects stay closed. Judge dissented (A).
- **Q7 → A.** `seen` / `floors` list only member devices; B lets throwaway churn freeze a space.

### P1b-21 Q4 — 2026-12-22 (Log entry "Orchestrator" on `task/P1b-21-retire-v1-crypto`)

- **→ A.** `max_diff_lines` 700 → 1 000: 644 of 993 lines are whole-file v1 deletions and 183 are
  ticket text; the real change is ~120 lines. B (land ticket text first) only moves lines around.

### P1b-21 — 2026-12-22 (Log entry "Planner (re-split)" on `task/P1b-21-retire-v1-crypto`)

- **Q1 → A.** Split: P1b-21 deletes v1 and flattens exports; new P1b-21b moves `src/v2` → `src`
  and migrates `apps/demo`. B (one 1 200-line diff) rejected for reviewability.
- **Q2 → A.** `SAFE_LOG_FIELDS` gains `space_id`, `epoch`, `author_device_id` now (ROADMAP.md:27),
  keeping the v1 pair while `packages/schema` is v1; `redact.test.ts` is updated under
  `allow_protected`.
- **Q3 → A.** Keep `export * as v2` as an alias until P1b-21b.

### Ephemeral-event vector — 2026-12-22 (P1b-20 round-2 open question; tickets P1b-34, P1b-35)

- **→ A, with padding first.** Ephemeral events (`crypto-spec.md:686-697`) get `sealEphemeral` /
  `openEphemeral` in `packages/crypto` and a vector in `vectors-v2.json` before Phase 1b freezes it
  (P1b-35, before P1b-21). Before that, P1b-34 adds `pad(JSON(event), 256)` to the spec formula:
  unpadded, the ciphertext length tells typing from composing and reveals a `recordId`, which
  `spaces.md:138-139` says the server must not learn. Premises checked: `crypto-spec.md:759`
  (§ Encodings normative, vectors cover each object), `:693` vs `:199` (no pad vs pad),
  `:877-878` and AGENTS.md #8 (immutable after 1b), `vectors-v2.test.ts:38` (whole-object
  `toEqual`), `scripts/vectors-v2.ts:53-61,449` (index-based draws; no overwrite).
- **B rejected** (freeze in Phase 7): adding an entry to `vectors-v2.json` after the freeze breaks
  #8 as written, and a second vector file needs a human ruling. Judge and both analysts agreed A is
  cheap (a thin wrapper over `aead.ts`); Analyst A alone raised the padding gap, verified above.
- **Revisit if:** the human prefers to drop the spaces.md promise instead of padding, or wants
  ephemeral events out of Phase 1b entirely (then a spec ticket narrows `crypto-spec.md:759`).

### P1b-27 — 2026-12-18 (Log entry "Planner (autonomous decision)" on `task/P1b-27-keyring-rules-spec`)

- **OQ2 → B.** The server keeps the LWW winner as the row and stores tie losers as stubs (with
  `seq`, returned by pull); it refuses only a version-1 squat or a same-device duplicate. A was
  rejected: the LWW winner could end up a stub with no ciphertext.
- **OQ3 → B + `role` in each `sealed` entry (visible to the server under `K_pub`).** The server
  accepts a transition only from an admin of its parent; without roles nothing stops a non-admin
  from freezing the space. Cost: the server learns who is admin.
  Its server half (tip and acceptance rule) was replaced by the human's R4-1 below (P1b-28); the
  `role` in `sealed` stands.
- **Round-3 #1 → B.** Covered role changes apply one by one (promotions, then demotions); a
  demotion that would leave no admin is skipped. A was rejected: it freezes the space for good.

### P1b-10 — 2026-12-21 (Log entry "Planner (autonomous decision)" on `task/P1b-10-device-revocation`)

- **OQ1 → A.** `revoked_device` is a `RecordError` code (client-verification step 2), and
  `apps/demo/src/flow.ts` joined `allowed_paths` for its one `REJECTION_TEXT` entry. B was rejected:
  a separate error class splits the rejection taxonomy callers map to `invalid`.

### P1b-08e — 2026-12-20 (Log entry "Planner (autonomous decision)" on `develop`)

- **OQ1 (EC-14) → B narrowed to W20.** A room admin's removal of user B is not blocked by W5b, the
  rule-4 W5, or a W20 whose `epoch` record E comes from B's device; W16, W19 and W21 still block it.
  A was rejected: a malicious or absent admin B whose redo the server refuses freezes the space for
  good (EC-10). Unrestricted B was rejected: W16 has no non-member exit, so a removal on a
  server-steered branch seals the next epoch to the dropped user and deepens the fork.

### P1b-30 — 2026-12-18 (Log entry "Planner (autonomous decision)" on `task/P1b-30-keyring-spec-stub-fixes`)

- **Round-1 #2 → A.** A write block caused by a revoked or non-member device's record clears (badge
  stays), and a room admin may remove that user despite it; admin stubs and pending candidates keep
  blocking. B (accept) lets one plain member freeze the space for good.
- **Round-1 #1 → B.** The W20 block clears only once the client applies a later transition from E's
  author, or that author is revoked, not a member or not an admin. A (redo-first writer rule) is
  silently defeated by a server that refuses the redo.
- **Round-2 amendment of #2.** Revocation alone no longer clears a block that may hide a transition
  (only removal does): a member's device is revoked only by its own user, so the exit helped no one
  and let a withheld `remove` leak through a retired honest device.

### P1b-29 — 2026-12-18 (Log entry "Planner (autonomous decision)" on `task/P1b-29-keyring-spec-stub-detection`)

- **Finding 3 → A** (judge dissented for B). A withdrawal acts only on a keyring record the reader
  holds as a stub; one of a record held as a row changes nothing and raises a banner naming the
  device and the server. B (rewind an applied transition) reverses "applied stays final" and can
  freeze every client for good.
- **Finding 6 → A.** A stub on top whose author can no longer write (revoked, or not a member in
  the applied state) shows a badge, not W5; floors never pass a stub on top whose author can write.
- **Finding 7 → A.** The W20 write block clears once the named `epoch` record's author device writes
  on the client's branch, or can no longer write. B (user acknowledges) was rejected: it lifts the
  guard against writing to a removed user.

### P1b-31 — 2026-12-19 (Log entry "Planner (autonomous decision)" on `task/P1b-31-record-format-version`)

- **Requirement 4 (`format_downgrade` guard) → B: drop it.** Readers order versions only by
  `(version, author_device_id)`, never by `format`; a writer still writes its newest `format` and
  never writes over a `newer_format` winner. The cross-record guard silently lost an honest offline
  edit from an older app (review round 1, finding 1). A (per-device guard) was rejected: it still
  loses edits after an app rollback on one device, needs several extra rules, and protects against
  neither the server (`format` is signed) nor a member. A minimum-`format` floor is a new edge case.

- **Round 2 #1 (author check of a `newer_format` record above the applied epoch) → b.** Checked
  like a stub with no row (no membership), held as `newer_format`, membership checked at the
  post-upgrade re-run. (a) would lose an honest joiner's newer-format records.

### P1b-08 — 2026-12-19 (Log entry "Planner (autonomous decision)" on `task/P1b-08-keyring-v2`)

- **OQ1 (a) → A.** A `remove` record's `role` equals the target's role in the applied state at its
  `epoch`; a mismatch makes a transition invalid (W10) or a leave ignored (W14). B (any value, never
  compared) can never be tightened once honest records carry `member` on admin removals.
- **OQ1 (b) → A.** `historyFrom` is absent on `remove` and `role` records (present → W10 / W14). B
  keeps a hostile, verified `historyFrom` in stored data, a divergence trap for INVARIANT #14.

## Answered

### Logs, budgets and exchange rates — answered 2026-12-22

- **INVARIANT #3 → A, tightened.** The server never logs user data, passwords, secrets or tokens;
  `method`, `route`, `status`, `duration_ms`, `purpose` and `reason` are allowed. `AGENTS.md` amended;
  P3-47 builds it.
- **Budgets (EC-158):** never negative. Zero is allowed ("spend nothing").
- **Exchange rates (EC-158):** never negative. Zero is refused too: it would turn an amount into nothing.
  P2b-17 builds both rules.
- **Online exchange rates:** deferred. Currency units and encrypted transactions come first, for the demo.

### P2b-05d — answered 2026-12-22 — a device's first login contradicts an INVARIANT

- **→ A: amend #12.** #12 in `AGENTS.md` now excepts a provisional session, which may only finish key
  setup for its own key. #19 is unchanged. P2b-05d writes the section in `docs/identity-and-auth.md`.

### P1b-28 round-2 S-1, S-2, S-3 — 2026-12-18: by the standing rule

Decided by the human's standing rule of 2026-12-18 (every security fault ends in a warning the
client derives from data it holds; visible over silent), not by the autonomous protocol. Written
into `crypto-spec.md`, `sync-protocol.md`, `client-verification.md` and `server.md` (P1b-29).

- **S-1 → A.** Every refused record gets a signed next version from its author (redo, deletion, or
  for a keyring record a `version` 2 withdrawal); a stub on top with no later version from its
  author shows W5 naming that device. The version-1 exemption is gone. B (accept silent hiding of
  version-1 records) breaks the standing rule.
- **S-2.** A stub in a transition's range keeps it pending (W5 after a full resync), never invalid;
  W10 and W19 only for transitions held fully as rows; W20 only for a finally skipped or superseded
  `epoch` record; a record naming a pending transition blocks writes.
- **S-3.** W20 blocks writing when the named branch's `sealed` lacks a user the applied state
  keeps; otherwise it stays a badge.

### P1b-28 round-1 #1 and #5 — 2026-12-18: A (stub-only), A (accept)

First decided without the human (Log entry "Planner (autonomous decision)" on
`task/P1b-28-keyring-spec-round4`), then confirmed by the human in chat on 2026-12-18. Written into
`crypto-spec.md`, `sync-protocol.md`, `client-verification.md` and `server.md` (P1b-28).

- **Round-1 #1 → A (stub-only).** A push the server refuses is kept as a stub (no ciphertext,
  own `seq`), so the author's `dev_seq` chain has no hole; ordinary records are redone under the
  same `record_id` at the next version, so a stub left on top still shows W5. B (signed void
  marker) was rejected: new payload field, and a lying server makes honest clients diverge.
- **Round-1 #5 → A (accept).** A malicious room admin can freeze a space for the others for good;
  recovery is a new space. B (recovery rotation) needs an exception to R4-1 and turns the freeze
  into a livelock. OQ3's "until another admin rotates" no longer holds.
  Per the human's rule of the same day, every freeze path ends in a named warning (W19).

### R4-1 — 2026-12-18: highest epoch

Server tip = highest-epoch accepted transition, lowest `seq` among equal epochs; it accepts only a
competitor at the tip's epoch or a transition into tip + 1, from an admin of the parent and of the
tip; the current epoch never goes down. Written into `sync-protocol.md` § Push (P1b-28).

### R4-2 — 2026-12-18: silent supersede

A from-join joiner treats its admission as superseded, silently, when an admin of the parent wrote
a lower-`seq` competitor on the same parent; it waits for the redo, W5 after a full resync, W16
only for a different parent. Written into `crypto-spec.md` § Epoch transitions (P1b-28).

### Q13 — 2026-12-15: A

`MessagePayload` gets `sentAt` (author-set ms, inside the ciphertext); clients show it, order by
`seq`, and badge a skew over 10 minutes (W13). Written into `spaces.md` and
`client-verification.md`; code in P2b-03.

### Q14 — 2026-12-15: OK

INVARIANT #27 added to `AGENTS.md`.

### Q15 — 2026-12-15: OK

Severities in `client-verification.md` stand as written.

### Q12 — 2026-12-15: A

The 6-user cap applies to every shared space in v1 (`ledger` and `chat`); written into `spaces.md`
under P1b-01.

### Q1 — 2026-12-14: A

1b proceeds before the 1a spike. P1b-04 uses Q8's default and is amended if 1a finds otherwise.

### Q2 — 2026-12-14: A

P2b-01 and P2b-02 run now as schema-only exceptions; set to `todo`.

### Q3 — 2026-12-14: A, plus a client setting

Trial decryption, no marker. A record whose signature verifies but which the reader cannot decrypt
is "hidden from me"; a client setting chooses between hiding such records entirely and showing a
"hidden from me" placeholder.

### Q4 — 2026-12-14: 4a yes, 4b as recommended

### Q5 — 2026-12-14: yes; 5b replaced by product caps; 5c as recommended

At most 5 devices per user and 6 users per shared wallet. `seen` lists every device of the space
(≤ 30) instead of a cap. Chat spaces: see Q12.

### Q6 — 2026-12-14: escrow password ≥ 8 characters; Argon2id per OWASP

- 6a: the escrow secret is a password of at least 8 characters (no digit-only PIN). It is not the
  login password (INVARIANT #11): the client refuses an escrow password equal to it.
- 6b: OWASP Password Storage Cheat Sheet minimum, `m = 19456 KiB (19 MiB), t = 2, p = 1`.

### Q7 — 2026-12-14: A

HPKE composed from `@noble/*`, checked against the RFC 9180 vectors.

### Q8 — 2026-12-14: raw `r || s`, 64 bytes

### Q9 — 2026-12-14: OK

### Q10 — 2026-12-14: yes

`apps/cli` added to `docs/architecture.md` Components and `AGENTS.md` Context.

### Q11 — 2026-12-14: OK

P0-01 and P0-02 merged into `main`. P1b-02 waits for a different-vendor review and the human's OK.

## 2027-01-02 — P5-103: what the writer checks before a later withdrawal

- **Decided (Claude; `gpt-6.2-sol` agrees):** `buildWithdrawal` requires, above version 1, the full prior envelope verified under
  its epoch's EK as a deletion plus the matching `refused_stub` receipt. Provenance, write permission and scheduling stay in
  `push.ts`. Relying on the caller alone was rejected: a direct caller could then sign a higher version over any record.
- **Correction, same day:** the receipt carries only `recordId`, `outcome` and `seq`, so the builder checks no hash or signature;
  `push.ts` binds the receipt to the queued copy.
