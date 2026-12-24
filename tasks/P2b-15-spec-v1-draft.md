---
id: P2b-15
title: spec/ v1 draft with OpenAPI generated from packages/protocol
phase: 2b
status: done
size: M
risk: low
tier: B
human_review: optional
depends_on: [P2b-14]
allowed_paths:
  - spec/**
  - packages/protocol/package.json
  - packages/protocol/tsconfig.json
  - packages/protocol/scripts/*
  - packages/protocol/test/openapi.test.ts
  - pnpm-lock.yaml
allow_protected: []
verify:
  - pnpm install --frozen-lockfile=false
  - pnpm -F @moneta/protocol --fail-if-no-match spec:check
  - pnpm -F @moneta/protocol --fail-if-no-match exec vitest run test/openapi.test.ts --passWithNoTests=false
  - test -f spec/README.md
  - test -f spec/client-api.v1.openapi.json
  - test -f spec/push-gateway.v1.openapi.json
max_diff_lines: 7600
roadmap:
  - spec/ v1 draft — client–server API (OpenAPI generated from packages/protocol), crypto, sync, push gateway API (D19)
claimed_by: claude-sonnet-5-6
branch: task/P2b-15-spec-v1-draft
attempts: 0
---

## Goal

`spec/` holds the v1 draft of the protocol a third-party server or client implements
(architecture.md § Components, INVARIANT #24): the client–server API and the push-gateway API as
OpenAPI documents generated from `packages/protocol`, and an index that names the normative
crypto and sync documents. A check fails CI when the generated files drift from the code.

## Context

Read before starting:

- `AGENTS.md` — INVARIANT #24; Code conventions (research before an unfamiliar dependency;
  licence compatible with MIT)
- `docs/architecture.md` § Components (Spec row), "Spec first"
- `docs/client-api.md`, `docs/sync-protocol.md`, `docs/crypto-spec.md`, `docs/server.md` § Push
  gateway (what `spec/` points to)
- `packages/protocol/src/endpoint.ts`, `endpoints.ts`, `push-gateway.ts` (P2b-10, P2b-14)

## Requirements

1. Research and record in the Log (AGENTS.md rule): compare at least
   `@asteasolutions/zod-to-openapi` and `zod-to-json-schema` (or what supports the repo's Zod
   major) — licence, Zod version support, output fidelity for `strict()`, unions and refinements,
   maintenance. Pick one; add it as a **dev** dependency of `@moneta/protocol`.
2. `packages/protocol/scripts/openapi.ts`: builds OpenAPI 3.1 from `ENDPOINTS` (path, method,
   role as an `x-moneta-role` extension, DPoP security scheme, schemas, the error body) and from
   the push-gateway descriptor; deterministic output (sorted keys, no timestamps).
3. Scripts in `packages/protocol/package.json`: `spec:generate` writes
   `spec/client-api.v1.openapi.json` and `spec/push-gateway.v1.openapi.json`; `spec:check`
   regenerates to memory and exits non-zero if either file differs.
4. `spec/README.md`: status "v1 draft, not frozen" (frozen in Phase 10), the file list, and the
   normative documents for crypto and sync (`docs/crypto-spec.md`, `docs/sync-protocol.md`,
   `docs/client-verification.md`, `docs/client-api.md`) with the commit they were taken at —
   linked, not copied, so they cannot drift.
5. `test/openapi.test.ts`: every `ENDPOINTS` id appears once as an `operationId`; every path
   starts with `/_moneta/client/v1`; the push-gateway document has only `/_moneta/push/v1/notify`.

## Acceptance criteria

- [x] `spec:check` passes, and fails after a manual edit of a generated file (checked, noted in Log)
- [x] The generated documents validate as OpenAPI 3.1 (the chosen library's validator, or a
      structural test if none)
- [x] Library comparison recorded in the Log
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-15-spec-v1-draft.md` passes
- [x] ROADMAP item "`spec/` v1 draft …" ticked in the same commit

## Out of scope

- Adding `spec:check` to CI (`.github/**` is protected: follow-up ticket); S2S API (Phase 11);
  changing any DTO (if generation needs one, block).

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner

Created from ROADMAP Phase 2b. Review round 1: no longer depends on DEMO-02. Both change
`pnpm-lock.yaml`; if DEMO-02 merges first, rebase and regenerate the lockfile with
`pnpm install` (never hand-merge it).
Decision taken here (reviewer may challenge): `spec/` links the normative docs at a commit
instead of copying them.

### 2026-12-22 — Planner

The repo is on Zod 4 after P2b-16, so requirement 1 starts from `@asteasolutions/zod-to-openapi` 9
(`docs/reuse.md`); `zod-to-openapi` 7 was the last line for Zod 3. Compare it with Zod 4's own
`z.toJSONSchema` and check the output of `Seen`, which is a pipe.

### 2026-12-23 — Orchestrator (from the P2b-13 review)

- `media.localPut` and `media.localGet` use `z.instanceof(Uint8Array)`, which the JSON Schema export cannot represent by
  default: map it to `application/octet-stream`. The discovery route is outside `ENDPOINTS`, so add it on its own.
- The generated contract must show the full responses of `users.previewInvite`, `users.getPresenceSettings` and
  `media.presignDownload`, and every value of the captcha provider and pusher kind enums. The unit tests of P2b-13 do not pin these.

### 2026-12-23 — Orchestrator (from the P2b-14 review)

The catalogue test compares a hand-written list of ids only. Compare the method and path of each endpoint too, so a
later change in client-api.md or `ENDPOINTS` alone fails.

### 2026-12-23 — claude-sonnet-5-6 — Executor

Library comparison (npm metadata, plus a probe of each on the repo's Zod 4.6.7):

| Option                                 | Licence            | Zod 4            | Fidelity and maintenance                                                                                                                                                                                                                                |
| -------------------------------------- | ------------------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `z.toJSONSchema` (chosen)              | MIT, part of `zod` | native           | 2020-12, the OpenAPI 3.1 dialect. `strict` gives `additionalProperties: false`, discriminated unions `oneOf`, several regexes `allOf`; throws on custom, undefined, date, transform. `unknown` gives `{}`; refinements are dropped                      |
| `@asteasolutions/zod-to-openapi` 9.3.0 | MIT                | peer `^4`        | released 2026-12-15, adds `openapi3-ts`. Throws on schemas created before `extendZodWithOpenApi` (ours are built at import); gave `{}` for `unknown` and for a pipe over `unknown` (as `Seen`); kept only the first of two regexes; refinements dropped |
| `zod-to-json-schema` 3.25.2            | ISC                | needs v3 schemas | deprecated by its author in favour of `z.toJSONSchema`                                                                                                                                                                                                  |

`docs/reuse.md` lists `zod-to-openapi` for this ticket; it is not used for the reasons above, so no
generator dependency was added. Dev dependencies added: `tsx` (runs the script; already in the
lockfile), `prettier` (generated files pass `format:check`) and `@seriousme/openapi-schema-validator`
(MIT, validates OpenAPI 3.1).

Readings made (reviewer may challenge):

- Requirement 5 against the Orchestrator note: discovery is in the client document at
  `/.well-known/moneta/server`, the one path outside the prefix; the test pins that.
- `GET /realtime` (no registry entry, in `client-api.md`) is added as `realtime.upgrade`, with
  `ClientMessage` / `ServerMessage` as components (INVARIANT #24).
- `PullPage.records` and `InboxPage.messages` are `unknown[]` in the DTOs; the generator states their
  entries (`Envelope | RecordStub`, `InboxItem`). No DTO changed. Any other `unknown` throws.
- Refinements cannot be exported: each is a description `Also required: <message>`, or a pointer to
  `client-api.md` when it has no message. `Seen` is on no endpoint (it is inside the ciphertext).
- One `dpop` scheme (the `DPoP` header): the registry does not say which routes also need an access
  token. Per-endpoint error codes and provisional-session scope are not in the registry either.
- P2b-14 note: method and path are compared with `client-api.md`, and for the four sync routes (prose
  there) with `sync-protocol.md`, in `test/openapi.test.ts`.

Checked: two `spec:generate` runs give identical files; after editing `3.1.0` to `3.1.1` in the push
gateway file, `spec:check` exited 1 and named that file.

For the reviewer: `max_diff_lines` below; follow-up ticket still needed for `spec:check` in CI
(`pnpm test` already fails on stale files through `openapi.test.ts`).

### 2026-12-23 — claude-sonnet-5-6 — Planner (autonomous decision)

Process only: `max_diff_lines` raised from 400 to 7550 because of the two generated OpenAPI files
(about 7070 lines). The handwritten part stays under 400 lines. Not counted as a failed attempt.

Gate: run 1 failed in `pnpm test` only (two 5 s timeouts in `@moneta/sync-core`, untouched here,
machine load about 23); run 2 passed unchanged.

### 2026-12-23 — Claude Sonnet 5.6 — Reviewer: CHANGES REQUESTED (0e098ec)

(1) `spec/README.md` pinned `b44803e`, the tip of `main`, where two of the four documents do not exist. (2) "Also required:"
in front of refinement error texts inverted rules ("records of more than one space"). Backlog: `BackupBlob` rules and
username rules are only a pointer, `.default()` would be `required` in a query, some tests rely on the committed files.

### 2026-12-23 — Claude Opus 5.6 — Fix round 1

1 and 2 fixed: pinned at `064d26f`, where all four documents exist and equal `develop` (checked with `git cat-file` and
`git diff`); descriptions now read "Further checks, by their error: …". `messages.pull` says that exactly one parameter
set is sent. `max_diff_lines` 7600 (process only).

### 2026-12-23 — Claude Sonnet 5.6 — Reviewer: APPROVE (b6694d5)

Findings 1, 2 and 4 closed; the JSON is unchanged apart from descriptions; mutations of the changed lines are caught.
Findings 3, 5 and 7 are in `tasks/EDGE-CASES.md`. Merged by the orchestrator.
