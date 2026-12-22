---
id: P2b-12
title: Protocol DTOs for discovery, users, contacts, spaces, media, pushers, realtime and the push gateway
phase: 2b
status: todo
size: M
risk: medium
tier: B
human_review: optional
depends_on: [P2b-05, P2b-11]
allowed_paths:
  - packages/protocol/src/discovery.ts
  - packages/protocol/src/users.ts
  - packages/protocol/src/contacts.ts
  - packages/protocol/src/spaces.ts
  - packages/protocol/src/media.ts
  - packages/protocol/src/pushers.ts
  - packages/protocol/src/realtime.ts
  - packages/protocol/src/push-gateway.ts
  - packages/protocol/src/endpoints.ts
  - packages/protocol/src/index.ts
  - packages/protocol/test/discovery.test.ts
  - packages/protocol/test/social.test.ts
  - packages/protocol/test/spaces-media.test.ts
  - packages/protocol/test/realtime-push.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/protocol exec vitest run test/discovery.test.ts test/social.test.ts test/spaces-media.test.ts test/realtime-push.test.ts
  - pnpm -F @moneta/protocol test
  - pnpm -F @moneta/protocol typecheck
max_diff_lines: 520
roadmap:
  - packages/protocol Zod DTOs for every client↔server endpoint + discovery document + capabilities, shared by apps/api and clients, versioned v1
claimed_by:
branch:
attempts: 0
---

## Goal

The rest of `docs/client-api.md` has DTOs: the discovery document and capabilities, usernames
and lookup, contacts, spaces, media, pushers, the realtime ticket and every socket message, and
the pusher notify API. With P2b-10 and P2b-11 this completes `packages/protocol` v1 (ROADMAP
Phase 2b item 4).

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #1, #15, #18, #20, #21, #23, #24, #25; Code conventions
- `docs/client-api.md` § Users, § Contacts, § Spaces, § Media, § Pushers, § Realtime,
  § Push gateway (P2b-05)
- `docs/identity-and-auth.md` § Discovery document (P2b-04), § Identity, § Contacts
- `docs/sync-protocol.md` § Listing spaces, § Realtime, § Errors; `docs/server.md` § Push gateway
- `docs/spaces.md` § Spaces (kinds), § Presence (states)
- `packages/protocol/src/*` (P2b-10, P2b-11 patterns); `packages/schema/src/username.ts`,
  `identity.ts`, `encoding.ts`

## Requirements

1. `src/discovery.ts`: `DISCOVERY_PATH = '/.well-known/moneta/server'`, `DiscoveryDocument`
   (reserved keys typed and checked; other top-level keys allowed and dropped, per
   identity-and-auth § Discovery document), `KNOWN_CAPABILITIES`, `capabilitiesOf(doc)` (known
   ones as a typed set, unknown ones ignored), `supportsVersion(doc, version)`, `parseServerKey`
   (`ed25519:` + 32 bytes).
2. `src/users.ts`, `contacts.ts`, `spaces.ts`, `media.ts`, `pushers.ts`: endpoints per
   client-api.md, `strict()`, usernames through `Username`, handle claims through `@moneta/schema`.
3. `src/realtime.ts`: the ticket endpoint and two discriminated unions, server → client and
   client → server socket messages, per client-api.md § Realtime (sync-protocol § Realtime table).
4. `src/push-gateway.ts`: notify request / response of `/_moneta/push/v1/notify` (not under
   `API_PREFIX`, not in `ENDPOINTS`; exported as its own descriptor).
5. Append the endpoint lists to `ENDPOINTS`; export through `src/index.ts`.

## Acceptance criteria

- [ ] One `ENDPOINTS` entry per endpoint of the client-api.md sections above (a test lists the
      expected ids); every client-api.md endpoint is now in `ENDPOINTS` (test compares the full
      id list, P2b-10 and P2b-11 included)
- [ ] Push notify and every push-related DTO have no `spaceId`, sender or content field (key-set
      test, INVARIANT #20); ephemeral socket messages carry only the fields of sync-protocol
      § Realtime
- [ ] Discovery: unknown top-level keys ignored, unknown capabilities ignored, a missing
      reserved key or a non-`https` `apiBase` rejected, a bad `serverKey` rejected
- [ ] Unit tests with failure paths for every DTO and function
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-12-protocol-discovery-social-spaces-dtos.md`
      passes
- [ ] ROADMAP item "`packages/protocol`: Zod DTOs for every client↔server endpoint + discovery
      document + `capabilities` …" ticked in the same commit

## Out of scope

- Handlers (Phase 3), OpenAPI (P2b-13), chat edits / reactions (Phase 8), federation (Phase 11).
  If client-api.md is unclear on a field, set `blocked` with the question.

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner

Created from ROADMAP Phase 2b. Many small files: if the diff exceeds `max_diff_lines`, block and
ask the Planner to split realtime and the push gateway out.
