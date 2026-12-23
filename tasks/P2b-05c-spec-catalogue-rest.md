---
id: P2b-05c
title: Spec the client API catalogue for users, contacts, spaces, media, pushers, realtime and push
phase: 2b
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P2b-05b]
allowed_paths:
  - docs/client-api.md
  - docs/sync-protocol.md
  - docs/server.md
  - docs/client-verification.md
  - docs/spaces.md
  - docs/identity-and-auth.md
  - docs/configuration.md
  - tasks/P2b-05c-spec-catalogue-rest.md
  - tasks/QUESTIONS.md
allow_protected:
  - docs/client-api.md
  - docs/sync-protocol.md
  - docs/server.md
  - docs/client-verification.md
  - docs/spaces.md
  - docs/identity-and-auth.md
  - docs/configuration.md
verify:
  - grep -q '^## Users' docs/client-api.md
  - grep -q '^## Contacts' docs/client-api.md
  - grep -q '^## Spaces' docs/client-api.md
  - grep -q '^## Media' docs/client-api.md
  - grep -q '^## Pushers' docs/client-api.md
  - grep -q '^## Realtime' docs/client-api.md
  - grep -q '^## Push gateway' docs/client-api.md
  - pnpm format:check
max_diff_lines: 700
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P2b-05c-spec-catalogue-rest
attempts: 0
---

## Goal

`docs/client-api.md` (P2b-05b) gains the remaining v1 endpoints — usernames and lookup, contacts
and blocks, space creation and member hints, media, pushers, the realtime ticket and every socket
message, and the pusher notify API — so P2b-13 and P2b-14 translate them to Zod without design.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #1, #15, #18, #20, #21, #23, #24, #26
- `docs/client-api.md` § Conventions (P2b-05b)
- `docs/identity-and-auth.md` § Identity, § Contacts (note rule from P2b-05a Q3), § Discovery
  document
- `docs/spaces.md` § Spaces, § Presence; `docs/sync-protocol.md` § Listing spaces, § Realtime,
  § Before genesis (P2b-05a Q5), § Errors, § Response bodies
- `docs/server.md` § Worker roles, § Push gateway, § Outbound requests
- `docs/configuration.md` § `usernames`, § `media`, § `presence`, § `push`, § `limits`

## Requirements

1. Add to `docs/client-api.md`: `## Users` (claim username with a handle claim, release, exact
   lookup by handle, invite link / QR token create and redeem), `## Contacts` (request with the
   note rule of P2b-05a Q3, list, accept, ignore, block, unblock), `## Spaces` (create per
   P2b-05a Q5, list — link sync-protocol § Listing spaces, member hint list),
   `## Sync and messages` (link to sync-protocol, no duplication), `## Media` (presign upload
   and download, the `local` driver's PUT / GET, quota errors, size from `limits.max_upload_size`),
   `## Pushers` (link server.md § Push gateway), `## Realtime` (ticket; every server → client and
   client → server message of sync-protocol § Realtime in JSON form; presence states of
   spaces.md), `## Push gateway` (`/_moneta/push/v1/notify`, request and `rejected` answer).
   Per endpoint: method, path, role, auth, request, response, errors; every path under its role's
   prefix (INVARIANT #23).
2. Write the existing shapes once: where sync-protocol or server.md already define one, client-api
   links to it, or moves it and leaves a link behind — never two copies.
3. Each rule a hostile server could break says what the client checks and shows, or that the
   server is trusted for it.

## Acceptance criteria

- [x] Every endpoint named in server.md § Worker roles for `generic` (users, contacts, spaces,
      pushers, realtime ticket), `media` and `realtime`, plus the push gateway, has an entry
- [x] Push notify and realtime messages carry no space id, sender or content beyond what
      INVARIANTS #20 and #21 allow
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-05c-spec-catalogue-rest.md` passes
- [ ] Human (or a different-vendor reviewer standing in) approves

## Out of scope

- Federation (Phase 11), admin API (Phase 10), chat edits / reactions (Phase 8); code.

## Open questions

_None._

## Decisions

- **Q1, media download → B.** A certified session that names an existing object id gets the ciphertext. The
  server promises nothing about membership and is not told the space. The client opens only files referenced
  by verified records. Rate limits and quota apply per user.
- **Q2, UnifiedPush → A.** `pusherUrl` is always an allow-listed gateway with the path
  `/_moneta/push/v1/notify`; for `unifiedpush`, `pushToken` is the gateway's opaque destination reference.
  Correct the UnifiedPush line of server.md § Registration.
- **Q3, invite → B.** A preview call returns the inviter's directory without using up the token. The contact
  request, sent only after the client checked the fingerprint and the user confirmed, carries the token and
  consumes it in the same step. No separate grant.
- **Q4, ephemeral sender → A.** A name is shown only after the AEAD opens and `fromDevice` matches a verified
  certificate of `fromUser` in the applied membership; mismatches are dropped. It stays a hint, never a
  decision, because members share the key.

The full option texts are in this ticket's git history (the blocked commit).

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner

Split from the first catalogue ticket in review round 1 (F1, F4). Size: ~200 new doc lines, ~30
changed lines where shapes move, ~90 ticket lines.

### 2026-12-23 — Executor

Blocked on the four policy decisions above. The catalogue feeds two DTO tickets, so it needs one
wire contract for each decision before either ticket implements it.

Own readings:

- `AGENTS.md` #1, #15, #18, #20, #21, #23, #24, #26 and #27, plus `docs/client-api.md`
  § Conventions. The remaining catalogue inherits closed requests, stripped response fields,
  certified DPoP sessions by default and explicit role ownership.
- `docs/identity-and-auth.md` § Discovery document, § Identity, § Contacts and § DPoP.
  Discovery already has its own shape. P2b-05a Q3 excludes contact notes. Invite redemption
  must preserve the fingerprint check before the client acts on the returned identity.
- `docs/spaces.md` § Spaces and § Presence, typing and composing, `docs/sync-protocol.md`
  § Listing spaces, § Before genesis, § Errors, § Response bodies and § Realtime. P2b-05a Q5
  puts creation in the first genesis push. Member lists are hints (W4), and socket `seq`
  notices trigger a pull. `/realtime/ticket` is the existing exact route to `generic`
  (P3-24); the socket belongs to `realtime`.
- `docs/server.md` § Worker roles, § Least privilege, § Storage ports, § Outbound requests and
  § Push gateway, plus `docs/configuration.md` § usernames, § limits, § media, § presence and
  § push. Read the ticket's `limits.max_upload_size` cross-reference as
  `media.max_upload_size`, the existing setting. No configuration move is needed.
- `docs/crypto-spec.md` § Files, § Ephemeral events and § Handle claims and pinning, and
  `docs/client-verification.md` § What the client takes from the server and § Warning
  catalogue. Media authenticity comes from the verified attachment record and file AEAD.
  Presence is approximate, and a push is a signal to pull.

The session protocol stops at the specification blocker. No catalogue changes, gate attempts,
or acceptance checks were recorded.

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Q1–Q4, small: spec text only, changeable until the DTOs ship. Q1: (A) needs an object-to-space link the
server does not have today. Q2: keeps one outbound path rule. Q3: fewer states and no transferable grant.
Q4: (B) drops the feature for a risk that only a co-member can cause. Revisit if: download abuse shows up, or
self-hosters need direct UnifiedPush.

### 2026-12-23 — Executor

Completed the catalogue using Q1–Q4 and moved the realtime and push wire shapes into it. No
exports changed. The gate passed; a catalogue check also matched 20 distinct endpoint IDs, both
transport routes and the notify and ephemeral-send field sets. Reviewer approval is pending.

Own readings: `AGENTS.md` #1/#15/#18/#20/#21/#22/#23/#24/#26/#27, client-api § Conventions and
§ Directory and backup, identity-and-auth § Discovery document, § Identity, § Contacts and § DPoP,
and P2b-05a Q3/Q5. Read spaces § Spaces and § Presence, typing and composing, sync-protocol § Listing
spaces, § Before genesis, § Errors, § Response bodies and § Realtime, server § Worker roles,
§ Storage ports, § Outbound requests and § Push gateway, configuration § usernames, § limits,
§ media, § presence and § push, crypto-spec § Files, § Ephemeral events and § JSON forms, and
client-verification § What the client takes from the server and § Warning catalogue.

Used `media.max_upload_size` from configuration. Kept the existing realtime message set by routing
space notices from the access index and treating presence subscriptions as a replaceable list.
Used the existing certified-session default for social endpoints and listed incoming requests only.

The handoff initially brought the diff above 420 lines. Preserved the role table's formatting and
recorded ticket ownership below it to reduce the diff.

### 2026-12-23 — Claude Sonnet 5.6 — Reviewer: CHANGES REQUESTED (796c082)

1. The contact requester never learns of acceptance. 2. No upload completion signal, so the purge either
   deletes live attachments or never runs. 3–11. Edge cases. 12–18. Nits. Q1–Q4 are reflected.

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Small, spec text only. The endpoint set closes with this ticket, so the cheap gaps are filled now:

- **F1 → `sent` hint.** `contacts.list` returns `{ requests, sent: [{ userId, accepted }] }`. For an accepted
  entry the client fetches the directory, applies the pin checks and writes its `contact` record. It does so
  without asking only for a request it holds itself; on a fresh device it asks the user first. An entry never
  requested adds nothing. The server drops an accepted entry when the client acknowledges it
  (`DELETE /contacts/sent/{userId}`).
- **F2 → explicit completion.** `POST /media/{objectId}/complete`, called before the referencing record is
  pushed; the server checks the size. Only uploads not completed within `media.unused_upload_expiry` are
  purged. `DELETE /media/{objectId}`, uploader only, frees the quota. Correct the wording in configuration.md.
- **F3 → `GET` and `PUT /users/presence-settings`**, with exactly the values of spaces.md § Presence.
- **F4, F5, F6:** a block removes the delivery permission both ways and hides the blocker's presence; add
  `GET /contacts/blocks`; repeating a request is idempotent, also with a token this pair already used; crossed
  requests count as acceptance only after each user accepted.
- **F8, F9, F12, F14, F17, F18:** as the review suggests, with `until` capped at receipt plus 10 s.
- F7, F10, F11, F13 and F16 go to the edge-case backlog. F15: align the link in identity-and-auth.md.

`max_diff_lines` 580. Revisit if: the social server design of Phase 7 needs other shapes.

### 2026-12-23 — Claude Sonnet 5.6 — Executor (fix round)

Applied F1–F6, F8, F9, F12, F14, F15, F17 and F18. F7, F10, F11, F13 and F16 are left for the
orchestrator. `docs/configuration.md` and `docs/identity-and-auth.md` were already in both path lists,
so the frontmatter paths did not change. The gate passes against `develop`. The human-approval box
stays open.

New IDs: `users.getPresenceSettings`, `users.putPresenceSettings`, `contacts.ackSent`,
`contacts.listBlocks`, `media.completeUpload`, `media.delete`.

Own readings, for the reviewer:

- Crossed requests (F6): neither request accepts the other. Delivery starts after both users accept.
- `sent[].accepted` turns `true` when the permission starts. An ignored request stays `false`.
- `contacts.ackSent` follows the pushed `contact` record or the user's refusal. It keeps pending entries.
- Presence settings wire form: `{ visibility: "contacts_and_members" | "contacts" | "nobody", hideLastSeen }`.
- An object is downloadable only after completion, because completion is where the size is checked.
- `media.delete` and `media.completeUpload` answer `forbidden` to a non-uploader.
- The client deletes only a file that no record uses, because the server cannot see references.
- A block overrides the presence visibility setting. `spaces.md` § Presence links the rule.
- The `media_purge` task line in `server.md` now matches the purge wording in `configuration.md`.

### 2026-12-23 — Codex gpt-6.3-astra — Reviewer: CHANGES REQUESTED (fd93e0c)

Blockers: (1) server-side S3 calls have no outbound purpose (INVARIANT 26); (2) deleting a published attachment
can destroy a file that a concurrent or offline edit still references. Should-fix: (3) a server hint of
acceptance makes the client write a contact (INVARIANT 27). Edge cases 4–8, nits 9–11.

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Small, spec text only. `max_diff_lines` 700.

- **1 → a purpose `object_storage`.** It covers the server's own calls to the S3 endpoint: size check at
  completion, deletion and `media_purge`. The host of `media.s3.endpoint` is added to its allow-list
  automatically, as the provider hosts are for `sso`. Paths: only objects of the configured bucket. All
  outbound rules apply; a private MinIO uses `allow_private_networks`. Add it to server.md § Outbound
  requests and configuration.md § `outbound`. The `local` driver makes no outbound call.
- **2 → never delete a published file by itself.** The client deletes automatically only an upload that it
  never referenced in a pushed record. Deleting a file that was published needs the user's explicit
  confirmation, after a warning that it is gone for every member and device for ever.
- **3 and 4 → the contact record is the user's own decision.** The requester's client writes its `contact`
  record when the user confirms the checked identity and sends the request; the accepting client when its user
  accepts. No server answer creates, changes or removes one. `sent[].accepted` only drives the display
  "waiting" or "accepted, according to the server" and says that delivery may start. This replaces the client
  behaviour of F1, the question on a new device included. The client calls `contacts.ackSent` once it has
  shown the acceptance. `contacts.accept` answers `{}` also while the other side of a crossed request is
  pending, and when repeated. Correct identity-and-auth § Contacts where it says "accepted contact".
- **5:** completing for the first time after `media.unused_upload_expiry` is `not_found`; repeating an earlier
  completion succeeds. Completion and purge exclude each other. server.md uses the wording of configuration.md.
- **6:** the app that previewed an invite is the one that confirms it. This is a client rule; the server checks
  only the token.
- **8:** a stop is an event with `until` at or before the time of sending. A receiver that opens and
  authenticates one clears that sender's indicator, then drops it.
- **9, 10:** link to the authoritative rules, as the review suggests.
- 7 goes to the edge-case backlog and 11 to P2b-14, both on `develop`.

Revisit if: users expect a deleted transaction to free its attachment space.

### 2026-12-23 — Claude Sonnet 5.6 — Executor (fix round 2)

Applied the newest planner entry: items 1, 2, 3 and 4, 5, 6, 8, 9 and 10. Items 7 and 11 are not in
this ticket. No path or limit change in the frontmatter.

Own readings, for the reviewer:

- With `force_path_style` off, the host added to `outbound.object_storage` is the bucket's host under
  the endpoint, because object requests go there.
- A reference is "pushed" once the client has sent it, also when the server refused it or did not answer.
- The requester keeps its `contact` record when the server refuses the request: no server answer
  removes one. A UMK-signed key change still follows W1 and W1b.
- A block ends the success answer of a repeated `contacts.accept`.
- A receiver knows a stop by an `until` that is not in the future. Spaces holds the rule.
- `spaces.md` § Chat now names the delivery permission instead of "accepted contacts".

### 2026-12-23 — Codex gpt-6.3-astra — Reviewer: CHANGES REQUESTED (955f302)

Blocker: automatic deletion can remove a completed upload that a queued, unsent record references. Edge cases:
media partition routing, stale stops, the outbound code. All ticket verify commands passed.

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision) and fix round 3

Small, spec text only. Automatic deletion now needs both: never published, and no local record, queued write,
draft or running push that can still publish the file. Only the uploading device does it, under the lock of its
write queue. Rejected: never deleting automatically, because an abandoned upload would hold quota for ever.
Edge cases and the crypto-spec nit are EC-291 to EC-294 on `develop`. Nit 6: identity-and-auth § Lookup now links `users.lookup` instead of repeating its shape. Revisit if: media gets a server-side
reference count.

### 2026-12-23 — Codex gpt-6.3-astra — Reviewer: APPROVE (46d1c44)

The fix round closes the findings of the previous review; no new one. Orchestrator gate pass before the merge.
