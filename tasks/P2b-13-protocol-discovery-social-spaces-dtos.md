---
id: P2b-13
title: Protocol DTOs for discovery, users, contacts, spaces, media and pushers
phase: 2b
status: done
size: M
risk: medium
tier: B
human_review: optional
depends_on: [P2b-05c, P2b-12]
allowed_paths:
  - packages/protocol/src/discovery.ts
  - packages/protocol/src/users.ts
  - packages/protocol/src/contacts.ts
  - packages/protocol/src/spaces.ts
  - packages/protocol/src/media.ts
  - packages/protocol/src/pushers.ts
  - packages/protocol/src/endpoints.ts
  - packages/protocol/src/index.ts
  - packages/protocol/test/discovery.test.ts
  - packages/protocol/test/social.test.ts
  - packages/protocol/test/spaces-media.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/protocol --fail-if-no-match exec vitest run test/discovery.test.ts test/social.test.ts test/spaces-media.test.ts --passWithNoTests=false
  - pnpm -F @moneta/protocol --fail-if-no-match test
  - pnpm -F @moneta/protocol --fail-if-no-match typecheck
max_diff_lines: 750
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P2b-13-protocol-discovery-social-spaces-dtos
attempts: 1
---

## Goal

The discovery document and capabilities, usernames and lookup, contacts, spaces, media and
pushers have Zod DTOs and `ENDPOINTS` entries, per `docs/client-api.md` and identity-and-auth
§ Discovery document.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #1, #15, #18, #20, #23, #24, #25; Code conventions
- `docs/client-api.md` § Users, § Contacts, § Spaces, § Media, § Pushers (P2b-05c)
- `docs/identity-and-auth.md` § Discovery document (P2b-04), § Identity, § Contacts (note rule,
  P2b-05a Q3)
- `docs/sync-protocol.md` § Listing spaces, § Before genesis, § Errors, § Response bodies
- `docs/server.md` § Push gateway (pusher registration); `docs/spaces.md` § Spaces (kinds)
- `packages/protocol/src/*` (P2b-10 … P2b-12 patterns); `packages/schema/src/username.ts`,
  `identity.ts`, `encoding.ts`

## Requirements

1. `src/discovery.ts`: `DISCOVERY_PATH = '/.well-known/moneta/server'`, `DiscoveryDocument`
   (reserved keys typed and checked; other top-level keys allowed and dropped, per
   identity-and-auth § Discovery document), `KNOWN_CAPABILITIES`, `capabilitiesOf(doc)` (known
   ones as a typed set, unknown ones ignored), `supportsVersion(doc, version)`, `parseServerKey`
   (`ed25519:` + 32 bytes).
2. `src/users.ts`, `contacts.ts`, `spaces.ts`, `media.ts`, `pushers.ts`: endpoints per
   client-api.md; request bodies `strict()`, responses per § Response bodies; usernames through
   `Username`, handle claims through `@moneta/schema`.
3. Append the lists to `ENDPOINTS`; export through `src/index.ts`.

## Acceptance criteria

- [x] One `ENDPOINTS` entry per endpoint of the five client-api.md sections (a test lists the
      expected ids)
- [x] Discovery: unknown top-level keys ignored, unknown capabilities ignored, a missing
      reserved key or a non-`https` `apiBase` rejected, a bad `serverKey` rejected
- [x] The pusher registration DTO carries no `spaceId` or content field (INVARIANT #20)
- [x] Unit tests with failure paths for every DTO and function
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-13-protocol-discovery-social-spaces-dtos.md`
      passes

## Out of scope

- Realtime and the push gateway (P2b-14); handlers (Phase 3); OpenAPI (P2b-15). If client-api.md
  is unclear on a field, set `blocked` with the question.

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner

Created from ROADMAP Phase 2b. Review round 1 (F12): realtime and the push gateway split out into
P2b-14.

### 2026-12-23 — Claude Sonnet 5.6 — Executor

Implemented all requirements. Gate: every check passes except diff size; tests were not cut.
44 hand mutations of the six new source files each made the new tests fail.

Readings made (all changeable later, no INVARIANT or crypto rule touched):

- The lookup query and contact request usernames accept only the canonical form
  (`Username` output equals input); nothing is normalised.
- `registration.captcha.siteKey` is required unless `provider` is `none`; with `none` it is accepted.
- `terms.documents[].url` must be `http` or `https` (the spec says only `url`).
- `apiBase` and `MediaUrl.url` must be `https`.
- `media.localPut` body and `media.localGet` response are `z.instanceof(Uint8Array)`.
- `pusherUrl`: any HTTPS host and port with the exact notify path, no userinfo, `?` or `#`; the
  allow-list stays the server's check.
- Lists (`spaces`, `requests`, `sent`) are parsed as a whole, not entry by entry.

For the reviewer: the last reading, and the `terms` URL scheme.

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Small, process only: `max_diff_lines` 750, no code change. Six endpoint families with failure tests do not fit 450,
and P2b-14 waits for all of them. Rejected: the split. Revisit if: never expected.

### 2026-12-23 — Claude Sonnet 5.6 — Reviewer: APPROVE (3faf21d)

Gate passes. Endpoint rows match client-api.md and discovery matches identity-and-auth; no INVARIANT issue. Edge cases
EC-296 and EC-297; test gaps and the JSON Schema note went to P2b-15.
