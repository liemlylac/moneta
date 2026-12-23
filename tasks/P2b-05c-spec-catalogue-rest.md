---
id: P2b-05c
title: Spec the client API catalogue for users, contacts, spaces, media, pushers, realtime and push
phase: 2b
status: blocked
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
  - tasks/P2b-05c-spec-catalogue-rest.md
  - tasks/QUESTIONS.md
allow_protected:
  - docs/client-api.md
  - docs/sync-protocol.md
  - docs/server.md
  - docs/client-verification.md
verify:
  - grep -q '^## Users' docs/client-api.md
  - grep -q '^## Contacts' docs/client-api.md
  - grep -q '^## Spaces' docs/client-api.md
  - grep -q '^## Media' docs/client-api.md
  - grep -q '^## Pushers' docs/client-api.md
  - grep -q '^## Realtime' docs/client-api.md
  - grep -q '^## Push gateway' docs/client-api.md
  - pnpm format:check
max_diff_lines: 420
roadmap: []
claimed_by: codex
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

- [ ] Every endpoint named in server.md § Worker roles for `generic` (users, contacts, spaces,
      pushers, realtime ticket), `media` and `realtime`, plus the push gateway, has an entry
- [ ] Push notify and realtime messages carry no space id, sender or content beyond what
      INVARIANTS #20 and #21 allow
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-05c-spec-catalogue-rest.md` passes
- [ ] Human (or a different-vendor reviewer standing in) approves

## Out of scope

- Federation (Phase 11), admin API (Phase 10), chat edits / reactions (Phase 8); code.

## Open questions

### Q1. Who may obtain a media download URL?

[Files](../docs/crypto-spec.md#files) puts the attachment ID and wrapped key inside the encrypted
record. The [media role](../docs/server.md#least-privilege) cannot read records and the
[Media port](../docs/server.md#storage-ports) is keyed by user. The download policy therefore
needs an explicit rule independent of the encrypted attachment reference.

- **(A) Space membership.** "Upload presign binds the object ID to a space. Download presign
  requires a certified session, that space ID and the object ID. It issues a URL only when the
  object belongs to that space and the caller is a current member according to the access index.
  The client only requests and opens files from verified records."
- **(B) Ciphertext access by object ID.** "Download presign requires a certified session and the
  object ID. Any such session that supplies a valid existing ID may obtain the encrypted object.
  The client only requests and opens files from verified records, using the file key from that
  record. The server makes no membership promise for ciphertext availability."

### Q2. What outbound request does a UnifiedPush target authorize?

[Pusher registration](../docs/server.md#registration-the-client-tells-its-server-which-pusher-to-use)
uses the distributor-supplied URL for UnifiedPush, while
[Outbound requests](../docs/server.md#outbound-requests) requires a path defined for the purpose.
The [notify contract](../docs/server.md#notify-the-server-calls-the-pusher-the-client-registered)
describes the pusher response only for APNs and FCM.

- **(A) Moneta gateway.** "Every `pusherUrl` is an allow-listed HTTPS Moneta gateway URL with
  path `/_moneta/push/v1/notify`. For `unifiedpush`, `pushToken` is an opaque gateway-issued
  destination reference. The gateway handles distributor delivery and returns the same
  `rejected` response as for other kinds."
- **(B) Direct distributor.** "For `unifiedpush`, `pusherUrl` is the HTTPS distributor URL.
  Outbound policy requires a configured host and path rule specifically for that distributor,
  checked at registration and delivery. Send a content-free wake-up to that URL using the
  distributor contract. `/_moneta/push/v1/notify` and its `rejected` response apply to gateway
  delivery only." This option needs the exact distributor request and rejection mapping in the
  outbound contract before publication.

### Q3. What does invite redemption authorize?

[Identity](../docs/identity-and-auth.md#identity) permits an invite token to reach a user
without a handle and requires checking the UMK fingerprint. [Contacts](../docs/identity-and-auth.md#contacts)
lets an invite holder send a request. A separate redemption endpoint needs to specify whether
it grants that permission or uses it.

- **(A) Redeem, then request.** "A certified session redeems the invite token for the inviter's
  directory and a short-lived, single-use contact-request grant bound to the redeemer and
  inviter. After checking the inviter's ID, server name and UMK fingerprint, the client may
  submit the grant with a separate contact request. Redemption alone sends no request."
- **(B) Redeem and request atomically.** "The invite flow returns the inviter's directory for
  fingerprint and pin checks before consuming the token. Only an explicit confirmation from
  the same certified session consumes that token and creates its pending contact request to
  the inviter. There is no transferable contact-request grant."

### Q4. How may the client attribute an ephemeral event?

[Realtime](../docs/sync-protocol.md#realtime) carries both `fromUser` and `fromDevice`.
[Ephemeral events](../docs/crypto-spec.md#ephemeral-events) binds the device ID in the AAD.
The user ID is server-stamped, and the ciphertext is authenticated with a shared space key.

- **(A) Attribute with verified directory evidence.** "Display a named indicator only after
  AEAD verification and matching `fromDevice` to a verified certificate of `fromUser` in the
  applied membership. Drop mismatches. Treat the resulting identity as an ephemeral hint
  because the space key is shared."
- **(B) Display activity without attribution.** "Display only an anonymous space activity
  indicator after AEAD verification and TTL checks. Never use the server's sender fields to
  display a named indicator or to make a membership decision."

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
