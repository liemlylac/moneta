---
id: P2b-05
title: Spec the client API endpoint catalogue
phase: 2b
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P2b-04]
allowed_paths:
  - docs/client-api.md
  - docs/architecture.md
  - docs/server.md
  - docs/configuration.md
  - docs/crypto-spec.md
  - docs/identity-and-auth.md
  - tasks/P2b-05-spec-client-api-catalogue.md
  - tasks/QUESTIONS.md
allow_protected:
  - docs/client-api.md
  - docs/architecture.md
  - docs/server.md
  - docs/configuration.md
  - docs/crypto-spec.md
  - docs/identity-and-auth.md
verify:
  - test -f docs/client-api.md
  - grep -q '^## Auth' docs/client-api.md
  - grep -q '^## Keys' docs/client-api.md
  - grep -q '^## Realtime' docs/client-api.md
  - grep -q 'client-api.md' docs/architecture.md
  - pnpm format:check
max_diff_lines: 550
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

`docs/client-api.md` lists every v1 client↔server endpoint with its method, path, worker role,
authentication, request and response fields (in the JSON forms of P2b-04) and error codes, so the
`packages/protocol` tickets (P2b-11, P2b-12) translate it to Zod without designing anything.
Today only sync pull/push, the space list, the realtime ticket and pushers have shapes; auth, SSO,
devices, the key directory, escrow, the to-device inbox, usernames, contacts, space creation and
media have none (INVARIANT #24 needs them in the spec).

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #11, #15, #16, #18, #19, #20, #23, #24, #25, #26
- `docs/server.md` § Worker roles (role ↔ prefix table), § Storage ports, § Push gateway
- `docs/identity-and-auth.md` (all), `docs/spaces.md` § Spaces, § Presence
- `docs/crypto-spec.md` § Device certificate, § Device revocation, § Recovery-key escrow,
  § Device link, § SAS and QR, § Handle claims, § SSO nonce binding, § Encodings (incl. the
  § JSON forms P2b-04 adds)
- `docs/sync-protocol.md` § Listing spaces, § Pull, § Push, § Errors, § Realtime
- `docs/configuration.md` § `registration`, § `usernames`, § `password`, § `sessions`, § `sso`,
  § `escrow`, § `limits`, § `media`, § `push`
- `packages/crypto/src/opaque.ts` (identities used today), `escrow.ts`, `device-link.ts`, `sas.ts`

## Requirements

1. Create `docs/client-api.md`: `## Conventions` (prefix `/_moneta/client/v1`, DPoP on every
   authenticated call, errors and closed DTOs per sync-protocol § Errors, JSON forms per
   crypto-spec), then one section per area — `## Auth`, `## SSO`, `## Devices`, `## Keys`
   (directory, backup blob, to-device inbox, device-link relay, escrow), `## Users`,
   `## Contacts`, `## Spaces`, `## Sync and messages` (link to sync-protocol, no duplication),
   `## Media`, `## Pushers`, `## Realtime` (ticket and every socket message), `## Push gateway`
   (`/_moneta/push/v1/notify`). Per endpoint: method, path, role, auth, request, response,
   errors. Every path sits under its role's prefix (INVARIANT #23; `server.md` table). Add the
   file to the `docs/architecture.md` document map and link it from `server.md` § Worker roles.
2. Decide and write these rules (recommendation first):
   1. **Login identity.** `opaque.ts` uses `user_id` as the OPAQUE client identity, so a client
      logging in by email must learn its `user_id` before KE3 — the server would reveal the
      email ↔ `user_id` link (email is private, `user_id` is public through username lookup) to
      anyone who knows an email. (A) recommended: the client identity of the **login**
      registration is the normalised email (credential identifier stays `user_id`, server-side
      only), and `userId` is returned only after a successful finish; changing the email
      re-registers OPAQUE. (B): keep `user_id`, return it at login start with a deterministic
      fake for unknown emails, and document the leak. If (A), amend crypto-spec § Recovery-key
      escrow's identity sentence and log that a `packages/crypto` follow-up ticket is needed
      (no OPAQUE vector exists, so no frozen vector changes).
   2. **Pepper transport.** crypto-spec says the escrow check "returns `pepper` inside the OPAQUE
      session" without a formula. Recommended, written into crypto-spec § Recovery-key escrow:
      `pepper_key = HKDF(session_key, "moneta:escrow-pepper:v2")` and
      `sealed = XChaCha20-Poly1305(pepper_key, nonce, pepper, AAD)` with
      `AAD = lp("moneta:escrow-pepper:v2", user_id, server_name)`; log the `packages/crypto`
      follow-up. No new vector (it would break the Phase 1b freeze, INVARIANT #8).
   3. **Account enumeration.** Login start answers an unknown identifier like a known one (OPAQUE
      fake record). Registration with an existing email: with email verification on, the same
      answer as a new one; with it off, `conflict` — a documented, accepted leak.
   4. **Contact request note.** The note is content, so the server must not read it: sealed to the
      recipient's UEK with HPKE (info label `moneta:contact-note:v2`), length-capped before
      sealing; or (B) drop the note in v1. Write the chosen rule into identity-and-auth § Contacts.
   5. **Devices.** Where the first device certificate is registered (registration finish or first
      login), that the DPoP key is the certificate's `dsk_pub`, and the 5-device cap
      (identity-and-auth § Devices, Q5). Fix `configuration.md`: `max_devices_per_user` default
      `20` contradicts the protocol cap of 5; the example's `max_pin_attempts` is the table's
      `max_password_attempts`.
   6. **Key directory answer:** `userId`, `serverName`, `umkPub`, `uekBinding`, `devices`,
      `revocations`, `rotations` and an optional `handleClaim`, with signed objects in the P2b-04
      JSON form; who may query it and its rate limit.
   7. **To-device inbox:** send (recipient device, opaque ciphertext, type `sas` | `link` |
      `verify`), list since a cursor, acknowledge; TTL and size cap. Device-link relay rides it or
      has its own rendezvous — choose one.
   8. **Space creation:** client-generated `spaceId` (UUIDv7), `kind`, `parentSpaceId?`; the
      genesis transition is then pushed through sync; what the server stores before genesis.
   9. **Media:** presign upload / download, the `local` driver's PUT / GET, quota errors, upload
      size from `limits.max_upload_size`.
3. Reuse the existing shapes (`sync-protocol.md`, `server.md` § Push gateway); write each endpoint
   once and link to it from the other doc.
4. Each rule that a hostile server could break says what the client checks and shows
   (`client-verification.md` warning or error), or that the server is trusted for it
   (`server.md` § What the server is trusted for).

## Acceptance criteria

- [ ] Every endpoint named in `server.md` § Worker roles and in ROADMAP Phase 3 (3a, 3c, 3c′,
      3c″, 3d, 3d′, 3e, 3f, 3g, 3h) has an entry with request, response and errors
- [ ] Decisions 2.1 – 2.9 are written (or their alternative, reason in Log); crypto follow-ups
      they create are listed in the Log for the Planner
- [ ] No DTO field carries financial or message meaning in plaintext (INVARIANTS #1, #20)
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-05-spec-client-api-catalogue.md` passes
- [ ] Human (or a different-vendor reviewer standing in) approves

## Out of scope

- Code; the federation API (Phase 11); admin API (Phase 10); chat edits / reactions (Phase 8).

## Open questions

_None_ — decisions 2.1 – 2.9 carry recommendations; settle disagreements in review or with
`docs/ai-workflow.md` § Autonomous decisions.

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner

Created from ROADMAP Phase 2b. Decisions 2.1, 2.2 and 2.4 are gaps found while planning: the
OPAQUE client identity, the pepper transport and the contact-request note.
