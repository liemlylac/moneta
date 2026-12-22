---
id: P2b-05b
title: Spec the client API catalogue for auth, SSO, devices and the keys role
phase: 2b
status: in-progress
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
max_diff_lines: 480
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

- [ ] Every auth, SSO, devices and keys endpoint needed by ROADMAP Phase 3 (3c, 3c′, 3c″, 3d)
      has an entry with request, response and errors
- [ ] The rules of requirement 2 and the configuration fixes of requirement 3 are written
- [ ] No DTO field carries a password, a key secret or a recovery phrase in clear (INVARIANT #11)
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-05b-spec-catalogue-auth-keys.md` passes
- [ ] Human (or a different-vendor reviewer standing in) approves

## Out of scope

- Users, contacts, spaces, media, pushers, realtime, push gateway (P2b-05c); code.
- Any decision listed in P2b-05a: apply its recorded answer; if one is missing, set `blocked`.

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner

Split from the first catalogue ticket in review round 1 (F1, F4, F6, F11). Size: ~230 new doc
lines in `client-api.md`, ~25 changed lines (numstat counts both sides) in four other docs, ~110
ticket lines.
