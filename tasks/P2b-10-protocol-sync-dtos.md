---
id: P2b-10
title: Create packages/protocol with the endpoint registry, errors, sync DTOs and record codecs
phase: 2b
status: review
size: M
risk: medium
tier: B
human_review: optional
depends_on: [P2b-05a, P2b-06, P2b-09]
allowed_paths:
  - packages/protocol/package.json
  - packages/protocol/tsconfig.json
  - packages/protocol/vitest.config.ts
  - packages/protocol/src/index.ts
  - packages/protocol/src/endpoint.ts
  - packages/protocol/src/endpoints.ts
  - packages/protocol/src/errors.ts
  - packages/protocol/src/sync.ts
  - packages/protocol/src/codec.ts
  - packages/protocol/test/endpoint.test.ts
  - packages/protocol/test/errors.test.ts
  - packages/protocol/test/sync.test.ts
  - packages/protocol/test/codec.test.ts
  - packages/protocol/test/e2e/push-pull-roundtrip.test.ts
  - pnpm-lock.yaml
allow_protected: []
verify:
  - pnpm install --frozen-lockfile=false
  - pnpm -F @moneta/protocol --fail-if-no-match test
  - pnpm -F @moneta/protocol --fail-if-no-match typecheck
max_diff_lines: 680
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P2b-10-protocol-sync-dtos
attempts: 1
---

## Goal

`@moneta/protocol` exists, versioned `v1`, shared by `apps/api` and clients: an endpoint registry
that ties every endpoint to one worker role and its path prefix (INVARIANT #23), the error body,
the pull / push DTOs of sync and messages, and the codecs between the wire entries and the byte
form `packages/crypto` signs and verifies. A pull page with one malformed entry never stalls sync
(INVARIANT #27). Later tickets (P2b-11 … P2b-14) add their endpoints to the same registry.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #1, #2, #3, #7, #10, #23, #24, #27; Code conventions (one
  `src/index.ts` per package)
- `docs/sync-protocol.md` § Pull, § Record entries, § Push, § Push result, § Errors (P2b-04),
  § Response bodies (P2b-05a Q6: closed or open page and push-result bodies)
- `docs/server.md` § Worker roles (roles and prefixes)
- `docs/crypto-spec.md` § Envelope, § JSON forms
- `docs/client-verification.md` § Record pipeline (step 1)
- `packages/schema/src/envelope.ts` (P2b-09), `encoding.ts`, `record.ts` (P2b-06)
- `packages/crypto/src/records.ts` (`RecordEnvelope`, `StubEnvelope`, `encryptRecord`,
  `verifyRecord`)
- `packages/schema/package.json`, `tsconfig.json`, `vitest.config.ts` (package layout to copy)

## Requirements

1. Package `@moneta/protocol` (`packages/protocol`), laid out like `packages/schema`; depends on
   `zod` and `@moneta/schema`; dev-depends on `@moneta/crypto` (e2e only). Exports
   `API_VERSION = 'v1'` and `API_PREFIX = '/_moneta/client/v1'`.
2. `src/endpoint.ts`: `Role` (the roles of server.md that own HTTP routes), `ROLE_PREFIXES`
   (role → path prefixes under `API_PREFIX`, from the server.md table), and `Endpoint` with the
   fields `id`, `method`, `path`, `role`, `auth` (`none` | `dpop`) and the Zod schemas `params?`,
   `query?`, `body?`, `response`. `defineEndpoint()` throws when `path` is not under one of its
   role's prefixes. `src/endpoints.ts` exports `ENDPOINTS`, the concatenation of every module's
   list (sync and messages here).
3. `src/errors.ts`: `ErrorBody` and the generic error codes of sync-protocol § Errors.
4. `src/sync.ts`: protocol ceilings `MAX_PULL_LIMIT = 500` and `MAX_PUSH_RECORDS = 500`
   (sync-protocol § Push; configuration may lower them, Phase 3a checks config ≤ ceiling); sync
   pull query (`since`, `limit` 1 … `MAX_PULL_LIMIT`); the messages pull query is one schema,
   `before` xor `since` (a union: exactly one of the two, plus `limit`); `PullPage`
   (`records: unknown[]`, `nextSeq`, `hasMore`), `parsePullEntry(value, spaceId)` returning
   `{ ok: true, entry }` (row or stub) or `{ ok: false, reason: 'malformed' }` and never
   throwing; `PushRecord`, `PushRequest` (1 … `MAX_PUSH_RECORDS`, every `spaceId` equal to the
   path's), `PushResult`; page and result bodies closed or open as § Response bodies says. The
   endpoints `sync.pull`, `sync.push`, `messages.pull` (one endpoint, the `before` xor `since`
   query) and `messages.push` in the registry.
5. `src/codec.ts`: `RecordBytes` / `StubBytes` (byte form, structurally the `RecordEnvelope` /
   `StubEnvelope` of `packages/crypto`, without importing it at runtime) and `encodePushRecord`,
   `decodeRecord`, `decodeStub`. Decoding rejects (returns an error result, never throws) any
   field the schema would reject.

## Acceptance criteria

- [x] Unit tests for every export with failure paths: `defineEndpoint` with a path outside its
      role's prefix; duplicate endpoint ids in `ENDPOINTS` (test); every `ENDPOINTS` path under
      its role's prefix (test iterates the registry, so P2b-11 … P2b-14 endpoints are covered
      automatically); `limit` 501; a messages query with both `before` and `since`, or neither; a push with a `spaceId` other than the path's; an empty push;
      `parsePullEntry` on a stub, a row, a row of another space, a row with an unknown key, a
      non-object; codecs on wrong lengths and non-canonical base64url
- [x] A type-level test (`expectTypeOf` or an assignment) shows `RecordBytes` is assignable to
      and from `@moneta/crypto`'s `RecordEnvelope`
- [x] `test/e2e/push-pull-roundtrip.test.ts`: `encryptRecord` → `encodePushRecord` → JSON
      string → `PushRequest` → a fake server assigns `seq` / `updatedAt` → JSON page →
      `parsePullEntry` → `decodeRecord` → `verifyRecord` succeeds and `RecordInner` parses; one
      flipped base64url character in `ciphertext` makes `verifyRecord` fail and the other
      records of the page still verify
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-10-protocol-sync-dtos.md` passes

## Out of scope

- Auth, keys, users, contacts, spaces, media, realtime, discovery (P2b-11 … P2b-14); OpenAPI
  (P2b-15); any server or client code.

## Open questions

The only gate failure is size (about 640 lines, ticket notes included, against `max_diff_lines: 480`); no design question.

- (A) Raise `max_diff_lines` to 660 and review as is (recommended: the code is complete and green).
- (B) Split: move `codec.ts`, `codec.test.ts` and the e2e test (about 200 lines) to a new ticket.

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner

Created from ROADMAP Phase 2b. Depends on P2b-06 for `RecordInner` and for ordering on
`pnpm-lock.yaml`. Size: ~45 lines of package scaffolding, ~170 source, ~170 test, ~95 ticket.
Review round 1: depends on P2b-05a (response strictness, Q6); `--fail-if-no-match` so the verify
fails while the package is missing (F3); protocol ceilings (F8); one `messages.pull` (F9).

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Implemented; every check passes except the diff size, so `blocked` as the size rule asks. No test
was dropped to fit. Mutations of each source file fail the tests.

Readings to check:

- `generic` takes every unclaimed path (server.md table), so `/realtime/ticket` is listed under it
  and matched before `realtime`.
- Queries are closed like bodies; `since` / `before` / `limit` are required and accept a number or a
  canonical decimal string.
- Push endpoints carry the optional `kind` / `parentSpaceId` query (§ Before genesis); a `kind` of
  the other role is rejected on every push.
- The registry body `PushRequest` only requires one space per batch; the server must call
  `pushRequestFor(pathSpaceId)` to check it against the path (Phase 3).
- `decodeRecord` accepts a row entry or a push record (the server checks pushed signatures).
- Not here: matching `results[i].recordId` and the result length against the request (§ Push
  result) needs the request, so it belongs to the client's sync code.

### 2026-12-22 — Claude Opus 5.6 — Planner (small decision)

Size question → A: `max_diff_lines: 680`. The codec is what the round-trip test exercises; splitting costs more.
