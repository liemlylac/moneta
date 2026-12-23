---
id: P2b-05b
title: Spec the client API catalogue for auth, SSO, devices and the keys role
phase: 2b
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P2b-05a, P2b-05d]
allowed_paths:
  - docs/client-api.md
  - docs/architecture.md
  - docs/server.md
  - docs/configuration.md
  - docs/identity-and-auth.md
  - docs/client-verification.md
  - tasks/P2b-05b-spec-catalogue-auth-keys.md
  - tasks/QUESTIONS.md
allow_protected:
  - docs/client-api.md
  - docs/architecture.md
  - docs/server.md
  - docs/configuration.md
  - docs/identity-and-auth.md
  - docs/client-verification.md
verify:
  - test -f docs/client-api.md
  - grep -q '^## Conventions' docs/client-api.md
  - grep -q '^## Auth' docs/client-api.md
  - grep -q '^## SSO' docs/client-api.md
  - grep -q '^## Devices' docs/client-api.md
  - grep -q '^## Keys' docs/client-api.md
  - grep -q 'client-api.md' docs/architecture.md
  - pnpm format:check
max_diff_lines: 800
roadmap: []
claimed_by: codex
branch: task/P2b-05b-spec-catalogue-auth-keys
attempts: 0
---

## Goal

`docs/client-api.md` exists and lists every v1 endpoint of the `generic` role's auth, SSO and
devices routes and of the `keys` role (key directory, backup blob, to-device inbox, escrow): method,
path, role, authentication, request and response fields in the JSON forms of P2b-04, and error
codes. P2b-11 and P2b-12 translate it to Zod without designing anything. P2b-05c adds the
remaining sections to the same file.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #11, #12, #15, #16, #19, #23, #24, #26
- `docs/server.md` § Worker roles (role ↔ prefix table), § What the server is trusted for
- `docs/identity-and-auth.md` § Discovery document, § Identity, § Login, § After login, § DPoP,
  § Devices, and the rules P2b-05a and P2b-05d wrote (login identity, § Sessions without a device certificate)
- `docs/crypto-spec.md` § Device certificate, § Device revocation, § Device link (line 131: the
  link channel rides the to-device inbox), § Recovery key, § Recovery-key escrow (incl. the pepper
  transport P2b-05a wrote), § SAS and QR, § SSO nonce binding, § JSON forms
- `docs/sync-protocol.md` § Errors, § Response bodies
- `docs/configuration.md` § `registration` (`hide_email_in_use`, line 158), § `password`,
  § `sessions`, § `sso`, § `escrow`, § `limits`
- `docs/architecture.md` § Accepted metadata leakage, § Document map
- `packages/crypto/src/opaque.ts`, `escrow.ts`, `device-link.ts`, `sas.ts`, `dpop.ts`

## Requirements

1. Create `docs/client-api.md` with `## Conventions` (prefix `/_moneta/client/v1`, DPoP on every
   authenticated call, errors and DTO strictness per sync-protocol § Errors and § Response
   bodies, JSON forms per crypto-spec) and the sections `## Auth` (email registration and login
   with OPAQUE, refresh, logout, password change), `## SSO` (native ID-token login with the nonce
   of crypto-spec § SSO nonce binding, browser start and code exchange with PKCE), `## Devices`
   (list, register certificate, revoke) and `## Keys` (publish own keys, query a user's keys,
   backup blob get / put, revocation and rotation publish, to-device inbox send / list /
   acknowledge carrying SAS, verify and device-link messages, escrow registration and check).
   Per endpoint: method, path, role, auth, request, response, errors. Every path sits under its
   role's prefix (INVARIANT #23). Add the file to the `docs/architecture.md` document map and link
   it from `server.md` § Worker roles.
2. Write these settled rules:
   - **Account enumeration** (follows `registration.hide_email_in_use`, configuration.md:158):
     login start answers an unknown identifier like a known one (OPAQUE fake record); registration
     with an email already in use gets the same answer as a new one, except when
     `hide_email_in_use: false`, where it gets `conflict`. List that `false` case under
     architecture.md § Accepted metadata leakage.
   - **Key directory answer:** `userId`, `serverName`, `umkPub`, `uekBinding`, `devices`,
     `revocations`, `rotations` and an optional `handleClaim`, signed objects in the P2b-04 JSON
     form; any authenticated user may query it, rate-limited; a client checks every signature
     against the pinned UMK and warns as client-verification says when one fails or a held
     revocation is missing.
   - **To-device inbox:** opaque ciphertext, type `sas` | `verify` | `link`; the TTL and size cap
     are configuration keys added to configuration.md § `limits`: `inbox_message_ttl` (default
     `7d`) and `max_inbox_message_size` (default `64K`), plus `max_inbox_messages_per_device`
     (default `1000`);
     the device-link channel uses it (crypto-spec:131), with no separate rendezvous endpoint.
   - **Devices:** the 5-device protocol cap (identity-and-auth § Devices); the DPoP key of a
     device is its certificate's `dsk_pub`; where the first certificate is registered follows
     P2b-05d.
3. Fix `docs/configuration.md` contradictions with the protocol: `sessions.max_devices_per_user`
   default `20` vs the protocol cap of 5 devices; the example's `max_pin_attempts` vs the table's
   `max_password_attempts`; `limits.max_members_per_space` default `100` vs the protocol cap of 6
   users per shared space (spaces.md § Spaces). A setting may lower a protocol cap, never raise it.
4. Each rule a hostile server could break says what the client checks and shows
   (client-verification.md), or that the server is trusted for it (server.md).

## Acceptance criteria

- [x] Every auth, SSO, devices and keys endpoint needed by ROADMAP Phase 3 (3c, 3c′, 3c″, 3d)
      has an entry with request, response and errors
- [x] The rules of requirement 2 and the configuration fixes of requirement 3 are written
- [x] No DTO field carries a password, a key secret or a recovery phrase in clear (INVARIANT #11)
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-05b-spec-catalogue-auth-keys.md` passes
- [ ] Human (or a different-vendor reviewer standing in) approves

## Out of scope

- Users, contacts, spaces, media, pushers, realtime, push gateway (P2b-05c); code.
- Any decision listed in P2b-05a: apply its recorded answer; if one is missing, set `blocked`.

## Open questions

_None._

## Decisions

**Q1, first link message → B, without a hash.** A link send names an offer by `ephPubNew` (base64url,
from the QR) instead of a device. An offer is scoped to one account: the sender is a certified device
of the same user. The new device claims the offer when it reads its inbox; the first session of that
account to claim it is bound to it, and only that session reads or acknowledges its messages. The
offer ends with the claiming provisional session, or after `inbox_message_ttl`. The QR format does not
change. Answers EC-208.

**Q2, `sas` and `verify` protection → A.** Every inbox message is opaque ciphertext to the server;
`sas` and `verify` are sealed to the recipient's UEK (signed by a UMK the sender has pinned or
verified, INVARIANT #13) and signed by a certified DSK. The byte format, with a version marker, is
P1b-38's; the catalogue only carries `type`, the address and `ciphertext`. A `link` message carries
the sender's public ephemeral key inside that opaque value.

**Q3, hidden duplicate with verification off → A.** `hide_email_in_use: true` with `email` registration
requires `requires_email_verification: true`; otherwise the server refuses to start and names both
keys. In hidden mode registration finish returns the same pending answer for a new and a used email,
with no session until the address is proven. Write this in configuration.md § `registration`.

**Q4, browser SSO nonce → A.** The start query carries `dpop_jkt` and a fresh 32-byte random value. The
server derives the OIDC nonce from them and its own `server_name`, and stores them with the PKCE
challenge. The exchange issues a session only after checking the one-use code, the PKCE verifier, a DPoP
proof whose thumbprint is the stored one, and the ID token's nonce recomputed from it.

**Q5, password change → A.** A certified session first finishes a fresh OPAQUE login exchange for the
current credential. The change is bound to that session and that credential, is consumed on success, and
ends every other session of the account. Devices keep their keys and certificates; they log in again.

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner

Split from the first catalogue ticket in review round 1 (F1, F4, F6, F11). Size: ~230 new doc
lines in `client-api.md`, ~25 changed lines (numstat counts both sides) in four other docs, ~110
ticket lines.

### 2026-12-22 — Executor

Blocked on the wire and authentication decisions above. Read `AGENTS.md`, `docs/ai-workflow.md`
and `tasks/README.md`; P2b-05a's login identity, pepper transport and response strictness decisions;
P2b-05d's provisional call list, first upload, and at-cap procedure; and ROADMAP 3c–3d.

Read the worker roles, server trust and storage ports in `server.md`; discovery, identity, login,
SSO, key setup, DPoP and devices in `identity-and-auth.md`; device certificates and revocation,
cross-signing, device link, recovery, escrow including pepper transport, SSO nonce binding, JSON
forms, signed objects, and SAS and QR in `crypto-spec.md`; errors and response strictness in
`sync-protocol.md`; the example and registration, password, sessions, SSO, escrow and limits in
`configuration.md`; document map and metadata leakage in `architecture.md`; trust and warnings
in `client-verification.md`; and `opaque.ts`, `escrow.ts`, `device-link.ts`, `sas.ts` and
`dpop.ts` in `packages/crypto/src`. The config example already uses `max_password_attempts`.

Gate attempt 1 against `develop` passed the dependency, scope, diff size, typecheck, lint,
formatting and existing test checks. It failed the catalogue and architecture-link checks.
Those deliverables await the spec decisions above, so further gate runs are deferred.

### 2026-12-23 — Claude — Planner (autonomous decision)

Open questions answered, small. Q1: B keeps the QR format, and the QR secret still authenticates the
channel, so the server learning a public key gains nothing. A needs device ids reserved before a
certificate exists. Q2: client-verification requires inbox messages sealed and signed end to end; B
needs an exception to that. Q3: configuration.md promises sign-up "never" reveals an account; B would
make that false at the next login. An operator without mail sets both keys to `false`.
Revisit if: P1b-38 cannot fit a sealed SAS message in the inbox size cap.

### 2026-12-23 — Executor

Blocked on the browser SSO nonce lifecycle and login password-change authorization. Q1–Q3
remain settled. The browser start and exchange DTOs and the password-change DTOs depend on the
answers to Q4–Q5 above.

Read `AGENTS.md`, `docs/ai-workflow.md`, `tasks/README.md`, the P2b-05a and P2b-05d decisions,
and ROADMAP 3c–3d. Checked discovery, identity, login, SSO, provisional sessions, DPoP and
devices in `identity-and-auth.md`. Checked certificates, revocations, recovery and escrow,
pepper transport, SSO nonce binding, JSON forms and SAS/QR in `crypto-spec.md`. Read server
trust, worker roles and storage ports, the error and response rules in `sync-protocol.md`, the
configuration sections in Context, the space cap in `spaces.md`, the document map and metadata
leakage in `architecture.md`, and the trust and warning rules in `client-verification.md`.
Read `opaque.ts`, `escrow.ts`, `device-link.ts`, `sas.ts` and `dpop.ts`. Checked P1b-38,
P2b-11, P2b-12, P5-51 and the supersession entry in P3-07 for any applicable decisions.

The scope gate against `develop`, Prettier on this ticket and `git diff --check` passed. No
full gate attempt was made in this round because the catalogue is pending the two decisions.

### 2026-12-23 — Claude — Planner (autonomous decision, round 2)

Q4: same shape as the `dpop_jkt` authorization parameter of RFC 9449; possession is proven where the
session is issued, so a proof at start adds a request and no safety. INVARIANT #19 holds. Q5: B lets
an unlocked, stolen session take the account over. Both small. Revisit if: a provider limits the nonce
or the redirect cannot carry the query.

### 2026-12-23 — Executor

Wrote the 37 client route contracts and the provider callback in `docs/client-api.md`. Applied
P2b-05b Q1–Q5 and the P2b-05a/P2b-05d session and wire rules. Corrected the device and member caps,
documented inbox defaults and the duplicate-email startup check, and linked the catalogue from
the architecture and worker roles. The YAML example already used `max_password_attempts`.

Own readings: `AGENTS.md`, `ai-workflow.md` session protocol, `tasks/README.md`, ROADMAP
3c–3d, and the P2b-05a and P2b-05d decisions. Read `server.md` trust, roles and ports;
`identity-and-auth.md` discovery, identity, login, SSO, recovery sessions, DPoP and devices;
`crypto-spec.md` certificates, revocation, recovery, escrow, pepper transport, SSO nonce, JSON,
signed objects and SAS/QR; `sync-protocol.md` errors and response strictness; `configuration.md`
registration, passwords, sessions, SSO, escrow, rates and limits; `architecture.md` document map
and metadata; `client-verification.md` input checks and warnings; and `spaces.md` shared-space
cap. Read `opaque.ts`, `escrow.ts`, `device-link.ts`, `sas.ts`, `dpop.ts` and `sso-nonce.ts`.
Cross-checked P1b-38, P2b-11, P2b-12 and P3-45.

Wire choices for review: first enrollment and signed revocation each use one user-partition
operation. Inbox list uses POST because it can claim an offer. List and ack use batches of up to 25. Escrow confirm references a successful check in the same session and consumes that authorization
with the counter reset. The OPAQUE byte lengths were checked against the installed package.

The full gate against `develop` passed. A catalogue check verified unique IDs and method/path
pairs, role prefixes and table columns. This ticket adds documentation only and has no code exports.
Human review remains pending.

### 2026-12-23 — Claude — Reviewer (round 1, 048bc96)

CHANGES REQUESTED. (1) blocker: login start against a pending registration told a registered email from an
unused one. (2) SSO sign-up could not carry a registration token or terms. (3) The provider callback had no
row and closed parameters. (4) Offer creation and empty polling unspecified. (5) Rejected inbox messages
could hide later ones. Nits 6–10.

### 2026-12-23 — Claude — Orchestrator (fix round 1)

Applied all ten with the reviewer's wording. Small decisions: no CAPTCHA on SSO sign-up (the provider already
checks); a new registration replaces a pending one; `keys.publishRevocation` stays for devices the
`generic` role no longer lists. SSO linking, email change and a first SSO login with a used email are
follow-ups in EDGE-CASES.md. `max_diff_lines` raised to 800 for review rounds.

### 2026-12-23 — Claude — Reviewer (round 2, 53caa96)

APPROVE. Round 1 findings addressed; no takeover through replacing a pending registration; the offer rules
are consistent. The four wording nits were applied with the reviewer's text.
