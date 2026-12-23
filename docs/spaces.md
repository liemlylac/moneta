# Spaces, wallets and chat (v2)

Product-level rules for wallets, history visibility, chat and live indicators. Key formats live in
[`crypto-spec.md`](crypto-spec.md), wire formats in [`sync-protocol.md`](sync-protocol.md).

## Spaces

D15. A **space** is one container for every kind of shared data:

```
space = { space_id (UUIDv7), kind, home_server, parent_space_id? }
        + signed membership + keyring of epoch keys + records with a per-space seq
```

| kind       | Use                                                                     |
| ---------- | ----------------------------------------------------------------------- |
| `personal` | One member (the user's devices): contacts, settings, read markers, pins |
| `ledger`   | A wallet: transactions, categories, budgets, snapshots, adjustments     |
| `chat`     | A DM (2 members) or a group chat; a wallet's chat is linked to it       |

- A wallet's chat is a separate `chat` space. The wallet names it in a signed
  [`linked_chat` record](#the-wallets-chat-linked_chat), and the client mirrors wallet membership
  changes to it (revoke from the wallet = revoke from its chat, new epoch in both). `parent_space_id`
  is a server-side listing hint only.
- Separate spaces let chat sync newest-first while the ledger syncs fully, without a plaintext
  per-record type column. `kind` is visible to the server per space — accepted metadata.
- Server-side the data is `spaces`, `space_members` (access-control index), `user_spaces` (per-user
  index) and `records`; no column carries financial or message meaning.
- Roles inside a space: `admin` (manage members, keys, history setting) and `member` (read/write
  records). Membership changes are signed by an admin device. The creator is the first admin.
  Admins may remove or demote anyone, admins included, but never the last admin. Every add and
  remove starts a new epoch; a role change takes effect with the rotation transition its writer
  adds in the same operation. A member may only leave: the leave starts no epoch, and the leaver
  can read new records until an admin's client writes the transition that removes them
  ([crypto-spec § Keyring](crypto-spec.md#keyring-and-epochs)).
- **Who is a member** is what the client computes by replaying the signed `membership` records. The
  server's `space_members` index and its member list API only decide routing and access; a client
  never shows a member, nor seals a key to one, on the server's word, and warns when the two differ
  ([client-verification W4](client-verification.md#warning-catalogue)).
- **Caps** (protocol constants, so integrity accounting stays bounded): at most 5 active devices per
  user and at most **6 users in any shared space** (`ledger` and `chat`, group chats included), so
  at most 30 devices write in a space. Clients reject a `membership add` beyond the cap as invalid;
  the server refuses it too. Raising a cap is a protocol version change.

### The wallet's chat (`linked_chat`)

A `linked_chat` record in the wallet's `ledger` space names the wallet's chat
([payload](#wallet-payloads)). It is always under `EK`, never `HK`. A record is **live** when its
winning verified copy is not a deletion.

1. A client takes the wallet → chat link only from the winning verified `linked_chat` record (or the
   one it keeps under rule 8), never from the server's `parentSpaceId`, which stays a listing hint
   ([sync-protocol § Listing spaces](sync-protocol.md#listing-spaces)).
2. The link is **trusted** only if the record's author is an `admin` in the wallet's applied state
   **and** in the named chat's applied state, and the client uses the named space neither as a wallet nor as
   its personal space: it has applied its genesis (a from-join member: its verified admitting
   transition) and holds no verified record in it of a `ledger`-only or `personal`-only kind.
3. An add is mirrored only over a trusted link, and only if every chat member is already a wallet
   member before the change. Else the client adds to the wallet only and says so
   ([client-verification W24](client-verification.md#warning-catalogue)).
4. A removal is applied to the named chat in the same operation over a trusted link. Over an
   untrusted link (rule 8 has its own cases) the client removes nobody from the chat by itself: it
   names the chat and asks its user, if they are an `admin` there. Whenever the chat keeps the removed
   user, the client warns that they can still read it (W24). A half-finished operation is retried at
   the next sync.
5. While two live `linked_chat` records name different chats, adds are withheld with a warning (W24)
   and rule 4 applies to each of them.
6. A promotion is mirrored like an add (rule 3), for a user who is already in the chat; a demotion like
   a removal (rule 4), never leaving the chat without an admin.
7. With a `from-join` invite, the inviting client writes the next version of `linked_chat` under
   `EK_{e+1}`, so the joiner can read it, but only if the link is trusted and its user is an `admin`
   of the chat: an invite never makes a link trusted or untrusted. Otherwise it writes none and says
   that the joiner holds no chat link (W24). An admin of both spaces may re-write an untrusted link
   after confirming the chat by name.
8. Only a wallet admin's version retires or replaces the link; a deletion by a wallet admin retires
   it. A winning version, deletion included, by an author who is not an `admin` in the wallet's applied
   state retires and replaces nothing and names no chat (an author later demoted or removed included):
   - a device that held a trusted link keeps using it for removals (rule 4), also across a rebuild
     ([sync-protocol § Client storage](sync-protocol.md#client-storage)), and shows W24. If its user is
     an `admin` of both spaces, it writes the next version of the record, naming the held chat, at its
     next sync; versions from several devices converge by the normal
     [conflict rule](sync-protocol.md#conflicts). It writes none, and keeps W24, while a stub shows a
     version by a wallet `admin` newer than the one it holds: that admin may have changed the link;
   - a device that never held it cannot know the chat's name: on every removal it shows W24, saying
     that the chat link was changed by a non-admin and the removed user may still read the chat, and
     lists as candidates the chats its user administers whose `parentSpaceId` hint names this wallet,
     for the user to pick. The hint never causes a removal by itself.

A wallet with no `linked_chat` record at all has no chat. Residual risk, accepted: if no device of
an admin of both spaces that holds the link is online for 90 days after a non-admin deletes it, the
deletion is purged, and a fresh device sees no link and does not warn at a removal (EC-185).

Whoever can set a trusted link can already add anyone to that chat, so the link grants nothing new.

## Wallets

- Money is an integer in the currency's smallest unit (INVARIANT #6).
- Wallet payloads (Zod in `packages/schema`): transaction, category, budget, wallet meta,
  `opening_snapshot`, `balance_adjustment`, `linked_chat`.
- Balance per currency (and per account, if accounts exist) is computed on the client from records,
  by the same formula for every member.
- Revoking a member starts a new epoch; the confirmation screen says plainly that it does not claw
  back data the person already downloaded.

### Wallet payloads

JSON forms per [crypto-spec § JSON forms](crypto-spec.md#json-forms); every object is closed. Each
payload holds its `kind` plus the fields below. `currency` is `^[A-Z]{3}$` in every payload; amounts
are safe integers in the smallest unit; every time is a `time` in milliseconds.

| `kind`               | Fields                                                                                                                                                               |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `transaction`        | `amount`, `currency`, `fxRateMicro?` (rate × 10⁶, integer), `occurredAt`, `categoryId?`, `note?` (≤ 2000), `merchant?` (≤ 200), `attachments?` (≤ 20, absent = none) |
| `category`           | `name` (≤ 100), `icon?`, `color?`                                                                                                                                    |
| `wallet_meta`        | `name` (≤ 100), `baseCurrency`                                                                                                                                       |
| `budget`             | `categoryId?` (absent = whole wallet), `amount`, `currency`, `period` (`weekly` \| `monthly`)                                                                        |
| `opening_snapshot`   | `balances`, `config` (below)                                                                                                                                         |
| `balance_adjustment` | `currency`, `delta`, `at`                                                                                                                                            |
| `linked_chat`        | `chatSpaceId` (`uuid`): [the wallet's chat](#the-wallets-chat-linked_chat)                                                                                           |

- Lengths count UTF-16 code units. An attachment is the object of
  [crypto-spec § Files](crypto-spec.md#files). `categoryId` is the `record_id` of a `category`.
- `occurredAt` is in milliseconds, like `sentAt` and every other `time`.
- A budget `amount` is at least 0, also in a snapshot; `fxRateMicro`, when present, is above 0.
  Transaction amounts, balances and `balance_adjustment.delta` keep their sign.
- `opening_snapshot`: `balances` is a list of `{ currency, amount }`, currencies unique, at most 100;
  `config` is `{ walletMeta?, categories, budgets }`, where `walletMeta` is `{ name, baseCurrency }`
  (absent when the wallet has none), a category is `{ recordId, name, icon?, color? }` (at most 200)
  and a budget is `{ recordId, categoryId?, amount, currency, period }` (at most 100). The inviting
  client refuses a from-join invite whose snapshot exceeds these caps or `limits.max_record_size`,
  and says why.
- `balance_adjustment`: `delta` is a non-zero safe integer; `at` is the author's time of the edit,
  never the edited record's `occurredAt`, which would reveal a pre-join date to a from-join member.

## History visibility

D18. When inviting someone to a wallet the admin chooses:

| Setting     | The new member sees                                                                                       |
| ----------- | --------------------------------------------------------------------------------------------------------- |
| `from-join` | **Default.** The opening balance at the join point, then every new transaction — never older transactions |
| `all`       | The whole history                                                                                         |

The wallet's default is configurable; the same choice applies to the wallet's linked chat. Because
`from-join` is the default, the path below is the main path, not an edge case, and is tested as such.

**Keys.** Each epoch has two keys:

```
EK_e   all current members          new records, opening snapshots, adjustments, config
HK_e   members with full history    edits to records a from-join member must not see
```

When no from-join member exists nothing is written under `HK_e`; it costs nothing.

**`all`** — the joiner receives `EK_{e+1}` from the `epoch` record that admits them, and every past
`EK` and `HK` in a `key_share` under `EK_{e+1}`.

**`from-join`** — the inviting client, in one operation:

1. starts epoch `e+1` (new `EK`, `HK`); the joiner receives only `EK_{e+1}`;
2. writes an **opening snapshot** under `EK_{e+1}`, signed by the inviter: balance per currency (and
   per account) at the join point, plus a copy of the config the joiner needs — wallet meta,
   categories, budgets;
3. records `historyFrom = e+1` for the joiner in the signed membership record and in the
   transition's `member_list`, from which the joiner takes the member list it cannot replay.

**Edits to pre-join records** while a from-join member exists: the editing client encrypts the new
version under `HK_current` (unreadable to the joiner, still current for revocation) and writes a
**balance adjustment** under `EK_current` containing only `{ currency, delta, at }`. Deleting a
pre-join transaction works the same: hidden version + adjustment. `linked_chat` is the exception:
every version is under `EK` ([the wallet's chat](#the-wallets-chat-linked_chat)).

- Balance = opening snapshot + transactions after the join + adjustments.
- The joiner trusts the snapshot's author (signature verified; the author must be an admin). A wrong
  snapshot is visible to full-history members, who see both.
- A from-join member's client does not show hidden edits: by default they are invisible; a setting
  shows a "hidden from me" placeholder instead ([crypto-spec § Records](crypto-spec.md#records)).
- Upgrading a member from `from-join` to `all` later = seal the older `EK`s and `HK`s to them
  (`key_share` record); from the next epoch they count as full history and receive `HK`.
- Invariant: a from-join member never receives a key that decrypts pre-join transactions.

## Chat

D16.

- A message is a record in a `chat` space: append-only, signed by the author device, encrypted with
  the current epoch key, padded. Edits, deletes and reactions are new records that reference the
  target `record_id`.
- Payload `message`: `{ body, sentAt, replyTo?, mentions?, attachments[], txRef? }`. `sentAt` (ms) is set
  by the author and shown as the message time; display order stays by `seq`
  ([client-verification](client-verification.md#what-the-client-takes-from-the-server)). `txRef` links a
  transaction in the [linked wallet](#the-wallets-chat-linked_chat); it resolves only for people who can read that wallet.
- DMs need the server's delivery permission between the two users
  ([client API § Contacts](client-api.md#contacts)).
- Sync: chat spaces pull newest-first with backward pagination; ledgers keep the full forward sync.
  Search runs on a local FTS table, as for transactions.
- **Forward secrecy**: none within an epoch in v1 — same model as the ledger, one sync engine, one key
  mechanism. Epochs rotate on membership change and periodically (e.g. weekly). Compromise of a
  user's UEK still reveals that user's history. Upgrade path: MLS-derived epoch keys
  ([crypto-spec](crypto-spec.md#keyring-and-epochs)).
- Read receipts: off in v1; later as read markers in the personal space.
- Notifications: content-free push, decrypted on the device ([`server.md`](server.md#push-gateway)).
- **Abuse**: block (server-enforced). "Report" = the reporter voluntarily sends the decrypted
  messages to their server admin. No server-side scanning is possible, by design.

## Presence, typing and composing

D22. All three are **ephemeral**: delivered live through the single `realtime` socket, never written
to the database, never sent as push, gone after their TTL.

### Typing (chat) and composing (wallet)

One mechanism, an ephemeral event in a space:

```
event = { kind: "typing" | "composing", action?: "create" | "edit", recordId?, until }
wire  = { spaceId, fromUser, fromDevice, nonce, ciphertext }   // AEAD under the space key
```

- Encrypted with the space's current key ([crypto-spec](crypto-spec.md#ephemeral-events)), so the
  server sees only "an ephemeral event from X in space S" — not typing versus composing, not which
  transaction. `fromUser` / `fromDevice` are stamped by the server from the authenticated socket.
- Key choice follows D18: an `edit` event about a pre-join record goes under `HK`, so from-join
  members don't learn it exists; a `create` event goes under `EK`.
- The client sends on start and every ~4 s while active, with `until` ≈ now + 6 s, and an explicit
  stop: an event with `until` at or before the time of sending. A receiver that opens and
  authenticates a stop clears that sender's indicator, then drops the event. The server rate-limits
  per device and drops anything older than a few seconds.
- Wallet UI: "A is adding a transaction…" and "A is editing this transaction" on the open record.
  This also warns before two people edit the same record (fewer LWW conflicts).

### Presence

User-level, computed by the server from live connections:

- States `online` (socket open, app in foreground), `idle` (backgrounded or no input for N minutes),
  `offline`; plus `last_active`, rounded (e.g. to 5 minutes).
- Stored only in Redis with a heartbeat TTL (sockets ping every ~30 s), sharded by `user_id`.
- **Visibility setting** per user: contacts and co-members / contacts only / nobody, plus "hide last
  seen". Default: contacts + co-members, last seen shown. It is set through
  [client API § Users](client-api.md#users). A [block](client-api.md#contacts) overrides it.
- **Subscribe, don't broadcast**: a client subscribes only to users currently on screen (open chat,
  wallet member list, contact page), up to a cap. The server pushes changes only to subscribers and
  debounces flapping, so presence cost grows with what users look at, not with everyone they know.
- A custom status text, if added later, belongs in the E2EE profile, not in presence.
