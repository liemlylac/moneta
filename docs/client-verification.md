# Client verification and warnings (v2)

The server stores and relays. It is never a source of truth: every fact a client acts on is either
signed by a key the client already trusts, or labelled as **server-asserted** and used only as a
hint. This is the same split a Matrix client keeps with its homeserver, made stricter: Moneta has no
server-side event graph, so the client also checks completeness itself
([crypto-spec § Integrity](crypto-spec.md#integrity-against-a-withholding-server)).

Three rules follow:

1. **Verify before use.** Nothing reaches a derived table, a balance, a notification or the screen
   until its chain verifies: signature → device certificate → UMK → membership → AEAD (INVARIANT
   #12).
2. **A failure is local to the item.** One bad record never stops sync, never replaces a verified
   record and never blocks other spaces. It is kept aside, counted and shown.
3. **Say what is wrong, in proportion.** A silent drop for noise, a badge for one item, a banner for
   a space, a blocking dialog only when acting would leak data or trust the wrong key.

The server's own checks (DPoP, membership, signature, caps, current epoch) are abuse control. A
client gives them no weight: it reaches the same result whether the server checked or not.

## What the client takes from the server

| From the server                               | Trusted because                                                                                                        | If it does not hold                                                   |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Record envelope + ciphertext                  | Device signature over `format` and the AAD (every other envelope field), AEAD                                          | Record is `invalid`; never applied (W3)                               |
| `seq`, `updated_at`, `deleted_at`             | Not trusted: `seq` orders pulls and display (and picks a transition), rest hints                                       | Never decides LWW or deletion; a dishonest transition pick shows W16  |
| Missing or older records                      | `dev_seq` accounting, `seen`, `keyringHead`, version chain, checkpoints                                                | Space `incomplete`, then "server is withholding data" (W5)            |
| A user's UMK / UEK (key directory)            | Pinned on first use or verified by SAS / QR; UEK signed by the UMK                                                     | Changed UMK: key-change warning (W1); never seal to it (INVARIANT 13) |
| Own keys, read before certification           | Not trusted: `UMK` / `UEK` come from the device link or the backup blob                                                | A mismatch: nothing is uploaded                                       |
| Device certificates                           | Signed by the owner's UMK                                                                                              | Certificate rejected; records from that device `invalid`              |
| Device revocations                            | UMK-signed `device_revocation`; a held one cannot be "un-revoked"                                                      | Directory answer missing a held revocation: server fault (W2)         |
| Space member list (`spaces/*/members`)        | Not trusted: members are the replay of signed `membership` records                                                     | Mismatch with the signed state: W4                                    |
| `parentSpaceId` (space list)                  | Not trusted: the wallet → chat link is the verified `linked_chat` record                                               | May list candidate chats; never decides a membership change           |
| Epoch keys                                    | Sealed to this device's UEK by a member whose chain verifies, in a signed record                                       | Key ignored; records under it stay `pending_key`                      |
| Username → `user_id` lookup                   | UMK-signed `handle_claim`                                                                                              | Lookup rejected; existing pins untouched                              |
| Presence, last active                         | Server-asserted                                                                                                        | Shown as approximate; never feeds a decision                          |
| Ephemeral sender                              | AEAD and a matching verified, unrevoked device certificate in applied membership. Shared key, so attribution is a hint | AEAD or certificate check fails → dropped silently                    |
| Attachment download                           | Opened with the file key from a verified record and checked against its authenticated size                             | Unavailable or “could not be decrypted”                               |
| Push notification                             | Carries nothing; only a "go and pull" signal                                                                           | Nothing to verify; content always comes from a verified pull          |
| Device-link relay, to-device inbox            | Sealed and signed end to end; a device link by its QR channel, not a signature                                         | Dropped; the link or share fails visibly to the user who started it   |
| Escrow password check, lockout                | Trusted for availability only; the key still needs the escrow blob to open                                             | A lying server can lock out, not read                                 |
| Discovery, server metadata, `server_name` key | TOFU per server, warning on change                                                                                     | W7                                                                    |

## Record pipeline

Each record a client receives goes through these steps, in order. A record enters `records_enc`
only once steps 1–4 pass, with the state from step 5; everything else goes to `records_rejected`
with its reason. The pull cursor advances past both, so a server that injects garbage cannot stall
sync.

1. **Shape.** Envelope fields parse (Zod); sizes within limits. Fail → `invalid` (`malformed`).
   A pull page is parsed first, then each entry on its own; an entry that fails its schema or
   whose `spaceId` is not the requested space is `malformed`, and the cursor still advances to
   `nextSeq` ([sync-protocol § Record entries](sync-protocol.md#record-entries)).
2. **Author.** `author_device_id` has a certificate chaining to a UMK the client holds for a member
   of the space at that `epoch`. A record of a transition into `e+1` is checked against the state at
   `e` (a from-join member's admitting transition as in crypto-spec § Epoch transitions), and
   genesis by [crypto-spec § Genesis](crypto-spec.md#genesis). A leave is an ordinary record of a
   member at its `epoch` ([crypto-spec § Roles and leaving](crypto-spec.md#roles-and-leaving)). A
   stub with no row is checked for shape, certificate chain, signature and ordering only, not for
   membership at its `epoch`
   ([crypto-spec § Integrity](crypto-spec.md#integrity-against-a-withholding-server) rule 2). So is
   a record with a `format` newer than the client supports at an epoch above the newest it applied:
   it is held as `newer_format` (step 5) and its membership is checked when it is re-run after the
   upgrade ([crypto-spec § Record format](crypto-spec.md#record-format)).
   For an unknown certificate, make one [directory](client-api.md#directory-and-backup) search
   across the client's own account, all users named by the space's `epoch`
   records (including former members) and the listed members. These names are hints only.
   Query each user at most once per pull and stop at the first certificate that passes the
   directory checks for that device, including [device ID admission](crypto-spec.md#device-id).
   A rejected certificate neither ends the search nor triggers W8.
   If still unknown → `invalid` (`unknown_device`). A revoked device's record
   is valid only at or below the revocation's `dev_seq` cutoff for that space
   ([crypto-spec § Device revocation](crypto-spec.md#device-revocation)); above it → `invalid`
   (`revoked_device`).
3. **Signature** over `lp("moneta:record:v2", format, AAD, nonce, SHA-256(ct))`. Fail → `invalid`
   (`bad_signature`).
4. **Ordering rules.** `version` passes the rollback guard and the version chain; `dev_seq` is not a
   duplicate with different content. Lower than held → dropped silently (an old copy, not an
   attack). Same `(author_device_id, dev_seq)` with a different hash, or a `prev_hash` that is not the
   `record_hash` of that device's held `dev_seq − 1` → `invalid` (`equivocation`),
   which also flags the author device. `format` plays no part in ordering. For colliding ids and withdrawal warnings
   (W5, W10, W12, W22) see the [withdrawal rule](crypto-spec.md#keyring-withdrawals).
5. **Decrypt** with `EK_epoch`, then `HK_epoch`. A `format` newer than the client supports →
   `newer_format`, not decrypted ([crypto-spec § Record format](crypto-spec.md#record-format)). A
   record no applied key opens, at an epoch where the client holds a transition it did not apply,
   or a role change at `e` that an applied transition into `e+1` does not cover → `superseded`
   ([crypto-spec § Concurrent transitions](crypto-spec.md#concurrent-transitions)), checked before
   `hidden`. A role change awaiting that transition is `verified`, not yet effective; a skipped
   role change ([crypto-spec § Epoch transitions](crypto-spec.md#epoch-transitions)) → `skipped`. No
   key for that epoch yet → `pending_key`, retried when a key arrives.
   `EK` fails and the reader holds no `HK` for that epoch → `hidden` (from-join, expected). Both held
   and both fail → `invalid` (`bad_ciphertext`).
6. **Payload.** Inner JSON parses against its schema (decrypted data is still untrusted);
   `seen` / `keyringHead` update the space accounting. Fail → `invalid` (`bad_payload`).
7. **Apply** to the derived tables. Only `verified` records get here. For stale rows see
   [Record format](crypto-spec.md#record-format).

A record that would replace a held, verified row is checked completely before the row changes; a
failure leaves the verified row in place.

| State          | Meaning                                      | In derived tables | Shown                                  |
| -------------- | -------------------------------------------- | ----------------- | -------------------------------------- |
| `verified`     | Steps 1–6 passed                             | yes               | normally                               |
| `pending_key`  | Signed and valid, epoch key not received yet | no                | "waiting for keys" placeholder (chat)  |
| `hidden`       | Valid, under `HK`, reader is from-join       | no                | hidden, or "hidden from me" (setting)  |
| `superseded`   | Valid, lost a keyring conflict               | no                | not shown; author re-writes it (W18)   |
| `skipped`      | Demotes last admin, or targets a non-member  | no                | badge on its author's device only      |
| `newer_format` | Valid, `format` newer than this app reads    | no                | badge "update to read it" (W23)        |
| `invalid`      | Failed a check; reason kept                  | no                | counted in W3; details in a debug view |

`pending_key` older than 7 days in a space where the client holds a later epoch becomes a W6
("some records could not be decrypted"). `invalid` records are kept 30 days for diagnostics, then
dropped.

## Warning catalogue

Severity: **blocking** stops the action until the user decides; **banner** sits on the space or
contact until resolved; **badge** marks one item; **silent** is logged (ids only, INVARIANT #3).

| Id  | Condition                                                                                | Severity                   | User sees / can do                                                                                      |
| --- | ---------------------------------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------- |
| W1  | A pinned contact's UMK changed. One rotation signed by the pinned UMK                    | banner                     | "Bob's security key changed"; contact drops to _pinned_; re-verify with SAS / QR                        |
| W1b | UMK changed with no valid rotation, or two conflicting rotations                         | blocking                   | Sharing keys with Bob is stopped until the user verifies the new key or blocks Bob                      |
| W2  | The server's directory omits a revocation or device change the client already holds      | blocking                   | "Your server returned outdated keys for Bob"; no key is sealed until the directory matches              |
| W3  | One or more records in a space failed verification                                       | banner                     | "N items in this wallet could not be verified and are not shown"; the count and reasons in details      |
| W4  | The server's member list differs from the signed membership                              | banner                     | "Your server lists someone who is not a signed member" (or the reverse); the signed list is what counts |
| W5  | Space stays `incomplete` after a full resync, a stub on top of a record included         | banner (badge: rule 3)     | "The server is withholding data" (stub on top: "or Bob's device has not re-sent it"); unconfirmed       |
| W5b | Writer rule 5: missing or withdrawn `keyringHead`, pending `epoch`, a newer-epoch stub   | blocking on write          | Writes wait on Bob's device or the server; badge once Bob is removed (revoking his device is no exit)   |
| W6  | Records stay `pending_key` though later epochs are held                                  | badge per item, banner     | "Some items could not be decrypted"; offer to request keys from another member                          |
| W7  | Server key or discovery data changed for a known `server_name`                           | blocking                   | Shown before login; continue only after the user confirms                                               |
| W8  | A new device appeared on the user's own account                                          | banner on every own device | "New device: Pixel 9 (TEE), 10:42"; one tap to revoke it as _compromised_                               |
| W9  | A device wrote two records with one `dev_seq`, or two transitions for one epoch          | banner                     | "Bob's device sent conflicting data"; that device's later records are shown with a badge                |
| W10 | A keyring record or transition breaks a crypto-spec § Keyring rule (author, all-or-none) | silent + W3 count          | Ignored; counted as invalid                                                                             |
| W11 | Contact or member is pinned but not verified                                             | badge                      | Grey shield next to the name; verified contacts get a check. Never blocks.                              |
| W12 | A push the server rejected, or a push that never gets a `seq`                            | badge on the item          | "Not sent"; retried until stored (row or stub), redone once, then once per new epoch; discard deletes   |
| W13 | A chat message's `sentAt` differs from the server's receive time by more than 10 minutes | badge                      | Clock icon on the message; its time is the author's claim                                               |
| W14 | A `membership` record outside a transition that is not a valid role change or leave      | silent + W3 count          | Ignored; counted as invalid                                                                             |
| W15 | An `epoch = 0` record other than the pinned genesis                                      | banner                     | "Someone tried to re-create this space"; the record is ignored, the space carries on                    |
| W16 | Lower-`seq` rival of the applied transition, `epoch` on skipped parent, own fork         | banner, blocking on write  | "Membership of this space forked"; the client keeps its branch, writes nothing; names both authors      |
| W17 | An admitting transition's `member_list` differs from the replayed state                  | banner                     | "A new member was shown a wrong member list"; names the inviter; the transition is ignored              |
| W18 | An own superseded record waits for an epoch it may be re-written under                   | badge on the item          | "Could not re-send"; re-sent once an epoch qualifies                                                    |
| W19 | W16 / held W12 over an admin's transition, held as rows, skipped invalid                 | banner, blocking on write  | "Alice (admin) froze this space": her verified role at `e`; remedy: a new space with the others         |
| W20 | A member's non-`epoch` record names an `epoch` record the client skipped or superseded   | badge or blocking banner   | "Bob's device is on Alice's other membership branch"; blocks writes while it drops a member             |
| W21 | A from-join joiner's admission superseded, no redo after a full resync                   | banner, blocking on write  | "Bob's invite lost to Alice's change; Bob has not re-added you, or your server has not delivered it"    |
| W22 | A withdrawal of a keyring record the client holds as a row                               | banner                     | "Your server told Bob's device its change was refused but delivered it to you"; nothing changes         |
| W23 | A verified record has a `format` newer than this app reads                               | badge; blocking on write   | "Written by a newer app version; update to read it"; above the applied epoch, blocks writes as W5b      |
| W24 | A wallet change not mirrored to its chat, or a non-admin changed the chat link           | banner                     | "Bob was not added to this wallet's chat", "Bob can still read this wallet's chat", or see below        |

When a non-admin changed the chat link
([spaces.md § `linked_chat`](spaces.md#the-wallets-chat-linked_chat), rule 8), W24 says so; on a
removal by a client that never held the link it adds "the removed user may still read the chat" and
lists the candidate chats.

Rules for the UI:

- Each banner names who or what is affected and offers one next action; no banner says only
  "something went wrong".
- Banners are per space or per contact and stay until the condition clears; dismissing hides it for
  that session only.
- A user can open a details view listing record ids, reasons and times (no plaintext, no keys), to
  copy into a bug report.
- Everything here also runs in `apps/cli`, which prints warnings as structured JSON so tests can
  assert them.

### Reading a rotated directory

Apply [After a rotation](crypto-spec.md#after-a-rotation) before acting on individual entries.

- A thief using A revokes a good device at zero. If admitted before A → B, zero persists
  (W3 on its records, W2 if omitted), even if the owner disputes it. First seen alongside
  or after the rotation, the same A revocation is rejected. A new A certificate cannot
  authenticate records (W3). Re-enrolment with a new identity triggers W8 on other own devices.
- A publish interrupted before commit leaves the old directory intact. If acknowledgement
  was lost, retry the identical bundle. Atomic publication cannot guarantee complete delivery.
  B without the required rotation from A raises W1b. A missing or invalid B binding or a UEK
  different from the rotation's is a key mismatch: refuse sealing and retry. Missing known
  device changes or revocations raise W2. An unseen omission may be undetectable.
- A → B then B → C gives a reader following each step W1 twice. An A reader presented C
  directly gets W1b and must verify before sharing. Reissue history under C. If an own
  cross-signature is withheld, it cannot establish a verified anchor to resolve conflicting
  rotations (W1b until re-verification).
- A fresh contact pinning B needs no A evidence. With B's history certificate at cutoff 5,
  record 5 can verify and 6 fails W3 even if the separate revocation is withheld. Stripping
  the embedded revocation invalidates the certificate (W3 on both records).

## Hostile-server tests

The client is tested against a server that lies. `apps/cli` drives a test double of the server API
that can, per request:

| Attack                                     | Expected client result      |
| ------------------------------------------ | --------------------------- |
| Flip a byte in ciphertext, nonce or AAD    | W3, row not replaced        |
| Swap two records' ciphertexts              | W3                          |
| Replay an old version of a record          | dropped silently            |
| Drop a record from the middle of a device  | W5 after resync             |
| Hide or stub an `epoch` / `remove`         | W5 / W5b until it is served |
| Serve a key directory without a revocation | W2                          |
| Replace a contact's UMK                    | W1b                         |
| Add a user to `spaces/*/members` only      | W4, user receives no key    |
| Serve a wrong `parentSpaceId`              | wallet's chat unchanged     |
| Inject a record from an unknown device     | W3                          |
| Reorder `seq` of non-competing records     | same derived state          |
| Return the same `dev_seq` twice, differing | W9                          |
| Change the server key                      | W7                          |
| `membership` not from its `epoch`'s device | W14                         |
| Serve a non-admin's `add` or `key_share`   | W10, state unchanged        |
| Withhold or stub one transition record     | pending, W5, W5b; no write  |
| Member names a bogus `keyringHead`         | W5b; badge once removed     |
| Revoked device names a withheld `epoch`    | W5b; revocation no exit     |
| Serve a lower-`seq` competitor late        | W16, state unchanged        |
| Pick the winner by assigning `seq`         | accepted; W16 where seen    |
| Serve a second `epoch = 0` record          | W15, state unchanged        |
| Serve a fake genesis first to a new device | own user's chain kept       |
| Refuse every push at the applied epoch     | W12, one redo per epoch     |
| Stub an honest push as refused             | W12, one redo, then W5      |
| Serve an accepted new record only as stub  | W5 naming its author device |
| Serve the LWW winner as stub, loser as row | W5 naming its author device |
| Record naming a pending transition         | waits, no write             |
| Tell an author "refused", serve rows to C  | W22 at C, names both        |
| Stub an honest LWW loser or old version    | no warning                  |
| Admin rival below a joiner's admission     | redo awaited, then W21      |
| Admin `epoch` on a skipped competitor      | W16, W19 (accepted risk)    |
| Invalid lowest-`seq` tip naming one admin  | W12 held, W19 (accepted)    |
| Record naming a skipped branch             | W20; blocks if it removes   |
| Serve W20 author's checkpoint, withdrawal  | W20 block stays             |
| Non-admin transition missing a `dev_seq`   | skipped at once, W10        |
| Server changes a record's `format`         | W3                          |
| Withhold a removed user's last write       | W5 badge naming the device  |
| Member deletes the chat link               | W24 until an admin restores |

Each attack is a CI test (ROADMAP Phase 5′) and stays green from then on.
