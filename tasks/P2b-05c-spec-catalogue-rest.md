---
id: P2b-05c
title: Spec the client API catalogue for users, contacts, spaces, media, pushers, realtime and push
phase: 2b
status: in-progress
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

_None._

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner

Split from the first catalogue ticket in review round 1 (F1, F4). Size: ~200 new doc lines, ~30
changed lines where shapes move, ~90 ticket lines.
