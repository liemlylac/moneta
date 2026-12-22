---
id: P3-31
title: Storage ports core: errors, ServerMeta, Lookups, Outbox, in-memory adapter, conformance harness
phase: 3
status: review
size: M
risk: medium
tier: B
human_review: required
depends_on: [P3-20]
allowed_paths:
  - apps/api/src/storage/errors.ts
  - apps/api/src/storage/keys.ts
  - apps/api/src/storage/storage.ts
  - apps/api/src/storage/storage.module.ts
  - apps/api/src/storage/index.ts
  - apps/api/src/storage/ports/server-meta.ts
  - apps/api/src/storage/ports/lookups.ts
  - apps/api/src/storage/ports/outbox.ts
  - apps/api/src/storage/memory/*
  - apps/api/test/storage/conformance/harness.ts
  - apps/api/test/storage/conformance/server-meta.ts
  - apps/api/test/storage/conformance/lookups.ts
  - apps/api/test/storage/conformance/outbox.ts
  - apps/api/test/storage/memory.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/storage/memory.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 900
roadmap: []
claimed_by: codex
branch: task/P3-31-storage-ports-core
attempts: 0
---

## Goal

The skeleton of D23: the error vocabulary, the partition-key types, the first ports that need no
record or auth shapes (`ServerMeta`, `Lookups`, `Outbox`), the `memory` adapter, and the
conformance harness every later port and adapter reuses.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #22 (domain code never imports a DB driver; one partition per call; shard key in every unique constraint), #25
- `docs/server.md` § Storage ports (rules 1-5, the ports table, conformance suite), § Scaling (shard keys, `Lookups` keyed by their own value), § Least privilege
- `docs/architecture.md` D20, D23
- `docs/configuration.md` § `storage` (`driver: memory`)
- Research first: compare how existing projects test several storage backends against one
  contract (for example Matrix Synapse's storage tests over SQLite/Postgres, the `abstract-level`
  and Keyv adapter test suites, Drizzle/Prisma adapter suites) and record the harness shape you
  chose in the Log.

## Requirements

1. `errors.ts`: `StorageError` base with `kind: 'already_exists' | 'conflict' | 'not_found' | 'unavailable'`
   and subclasses; ports throw them, never driver errors (an adapter maps its own).
2. `keys.ts`: branded string types `SpaceId`, `UserId`, `DeviceId`, `ServerName`, `Username`,
   `EmailHash`; constructors validate the canonical forms of `docs/crypto-spec.md § Field types`.
3. Ports (interfaces only, async, one partition per call):
   - `ServerMeta` (reference table): `getServerName()`, `putServerNameIfAbsent(name)` returning the
     stored value (so the caller compares), `getOrCreate(key, value)` for other once-set values.
   - `Lookups` (partition = the looked-up value): `insertIfAbsent(kind, value, userId)`, `get`,
     `delete(kind, value, expectedUserId)`; kinds `username`, `email_hash`. A released username
     stays reserved until `releasedUntil` (the cooldown), `insertIfAbsent` by another user fails
     inside it.
   - `Outbox` (partition of the source write): `claim(partition, limit, leaseMs)` returns entries
     not claimed by someone else; `ack(id)`; `purgeProcessed(olderThan)`. Entries are appended by
     the port methods that write the authoritative row (later tickets), through an internal
     `OutboxWriter` interface defined here.
4. `storage.ts`: `Storage` aggregate type (initially these three ports; later tickets add fields),
   `createStorageRegistry()` (an empty registry with `register(driver, factory)` and
   `create(config, options)`) and `createStorage(config: StorageConfig, options: StorageOptions):
Promise<StorageHandle>`, which uses the default registry, where
   `StorageOptions = { roles: string[]; mayMigrate: boolean }` (`roles` = the worker roles this
   instance enables, `['all']` included as such; `mayMigrate` = this instance may run schema
   migrations; both are required, the caller decides) and
   `StorageHandle = { storage: Storage; close(): Promise<void> }`. The default registry holds
   `memory`; an unregistered driver is a typed "adapter not registered" error (P3-37 adds
   `postgres` to the default registry). Adapters with per-role credentials use `roles`; the memory
   adapter ignores both. The factory awaits any start-up work the adapter needs.
   `storage.module.ts`: `STORAGE` injection token and a global `StorageModule.forRoot(storage)`
   providing it by value, like `ConfigModule`; P3-32 creates the storage at boot and mounts it.
5. `memory/`: the adapter, with atomicity through synchronous critical sections; no sharing of
   mutable state across `createMemoryStorage()` calls.
6. Conformance harness `defineConformance(name, factory)` where `factory` returns a fresh
   `Storage` and a `close`; each port has a suite file exporting `serverMetaSuite(ctx)` etc.
   Suites include concurrency tests (parallel `insertIfAbsent` of the same username: exactly one
   wins; two `claim` calls never return the same entry).

## Acceptance criteria

- [x] `memory.test.ts` runs every suite against the memory adapter
- [x] Failure paths: duplicate `insertIfAbsent`, `delete` with the wrong `expectedUserId`, `ack` of an unknown id (idempotent), invalid canonical ids rejected by the branded constructors
- [x] A test proves two `createMemoryStorage()` instances are isolated
- [x] No file under `apps/api/src` outside `storage/` imports from `storage/memory`; domain code imports only `storage/index.ts`
- [x] `StorageModule.forRoot(storage)` makes `@Inject(STORAGE)` resolve to that storage
- [x] A fresh `createStorageRegistry()` rejects every driver with the typed "not registered" error;
      a factory registered on it receives `roles` and `mayMigrate` unchanged. No test asserts that
      the default registry lacks `postgres`
- [x] Every function, class and schema this ticket exports has a unit test, failure paths included
- [x] `scripts/ai/gate.sh tasks/P3-31-storage-ports-core.md` passes

## Out of scope

- Ports that need record, auth or key shapes (P3-33, P3-34, P3-35)
- Postgres (P3-36..P3-38), BullMQ and Redis
- The `server_name` start check and creating the storage at boot (P3-32)

## Open questions

_None. Answered under Decisions._

## Decisions

- **`EmailHash` form (orchestrator, 2026-12-22): option B.** Unpadded base64url of the 32-byte digest,
  exactly its 43-character canonical encoding (unused bits zero); other spellings are rejected.
  Storage validates the encoding only; deriving the digest belongs in `packages/crypto`.
- **Outbox routing (orchestrator, 2026-12-22): option B.** An outbox id contains the source partition
  kind, source partition key and local entry id. `ack(id)` marks the entry processed after successful
  idempotent delivery, even if its lease expired or it was reclaimed; unknown ids and repeated acks
  are no-ops. `purgeProcessed(partition, olderThan)` replaces `purgeProcessed(olderThan)` of
  requirement 3 and removes processed entries of that partition only (INVARIANT #22). Consumers must
  be idempotent.

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3b. `human_review: required`: these interfaces are the contract every
later adapter and domain ticket depends on.

### 2026-12-22 — Claude — Planner (review round 1)

`createStorage` now takes the role name and returns a handle with `close()`; added `StorageModule` / `STORAGE`. The ROADMAP box 3b is ticked by P3-38, the last ticket of the group.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 11: the "not registered" test uses an isolated empty registry, so P3-37 need not edit it;
the factory receives the enabled roles and an explicit `mayMigrate`.

### 2026-12-22 — Executor

Read `AGENTS.md` INVARIANTS #2, #22 and #25, `docs/ai-workflow.md` § Session protocol,
`tasks/README.md`, `docs/server.md` §§ Least privilege, Scaling and Storage ports,
`docs/architecture.md` D20 and D23, `docs/configuration.md` § Storage,
`docs/crypto-spec.md` §§ Field types and JSON forms, and `docs/identity-and-auth.md` § Identity.
Checked the downstream Postgres schema and conformance requirements in P3-36 and P3-37.

- Synapse uses database-backed tests across SQLite and PostgreSQL with homeserver fixtures
  (from memory, not checked). Its server fixtures exercise integration at the cost of additional
  setup. Recent Synapse releases use AGPL (from memory, not checked).
- Abstract-level uses reusable contract tests supplied with a backend factory
  (from memory, not checked). That shape keeps setup and teardown backend-specific, while the
  shared assertions exercise the public API. Its license is MIT (from memory, not checked).

The proposed harness follows the local contract in `docs/server.md` and this ticket: one shared
suite per port and a fresh adapter fixture with a close hook. The comparison is background
only, and no external code is needed.

Blocked before implementation on the two contract decisions above. No gate run was made
under the Session protocol's ambiguity path. Acceptance boxes remain open.

### 2026-12-22 — Planner (autonomous decision)

Small questions, decided by the orchestrator alone: see Decisions. The options are in the commit
before this one. Back to in-progress, attempts 0.

### 2026-12-22 — Executor

Read AGENTS.md (#22, #25), the Session protocol, tasks/README.md, server.md (Least privilege,
Scaling, Storage ports), architecture.md (D20, D23), configuration.md (storage, usernames),
crypto-spec.md (Field types, JSON forms), identity-and-auth.md (Identity), and spaces.md (Spaces).
Checked the downstream adapter and schema tickets P3-36 and P3-37.

- Synapse uses homeserver fixtures for multi-database tests (from memory, not checked), an
  integration-heavy approach. Recent releases are AGPL (from memory, not checked).
- Abstract-level uses factory-driven backend contract tests (from memory, not checked), with
  adapter-specific setup. Its license is MIT (from memory, not checked).

The local storage spec drives the fresh-fixture, one-suite-per-port design. The fixture exposes an
internal writer for outbox seeding. Callers supply the absolute username release deadline so the
adapter does not own the configurable cooldown. Missing deletes are idempotent, and retries against
a released username preserve the original deadline. No external code was used.

Gate attempt 1 found type and lint issues, which were fixed. Attempts 2 and 3 passed scope,
typecheck, lint, formatting, and all 23 storage tests. The full test command still fails at
the existing API test “cuts a started response and logs the exception” with `listen EPERM` on
`127.0.0.1`. The escalated gate request could not launch. Blocked pending a gate run with loopback.

### 2026-12-22 — Orchestrator

Read the diff and ran the gate against develop outside the Codex sandbox, where the loopback test can
bind `127.0.0.1`: PASS, 691 lines. The three failed attempts were the sandbox's network denial, not the
code, so attempts go back to 0. Acceptance boxes ticked; status review.

### 2026-12-22 — Claude Opus 5.6 — Planner (review of efa41e3: CHANGES REQUESTED)

Fix findings 1–6 and 8 of the review. Small decisions:

- **Finding pending partitions.** The `Outbox` port gets `listPending(limit)`: partitions that hold an
  unprocessed, unleased entry, oldest first. Only the `outbox` task calls it, as a sweep behind the
  queue notification, so a lost notification delays an index update and never loses it. It is not a
  request path (server.md § Storage ports rule 1 speaks of request paths); each adapter may answer it
  shard by shard.
- `purgeProcessed` returns the number of entries it removed.
- Finding 9: a delete of an expired released name is a no-op for everybody, as `get()` says it is free.

### 2026-12-22 — Claude Sonnet 5.6 — Executor (review round 1 fixes)

- Finding 2: suite test with two non-owners claiming an expired released name; findings 3, 4:
  `purgeProcessed` returns the count, many entries and consumers in the claim race.
- Finding 5: invalid-argument tests moved into the suites. Finding 6 (reading): invalid `limit`,
  `leaseMs`, `releasedUntil` throw `RangeError`, a caller bug and not a storage outcome.
  `releasedUntil` is now checked even when the row is missing.
- Finding 8: `2024` and `0x7f.1` pass the schema and only `canonicalHost` rejects them.
- Finding 9: deleting an expired released name is a no-op for everybody.
- `listPending(limit)` added. "Oldest" means the oldest unprocessed, unleased entry of a partition.
- Finding 1: the ticket limit is 900 lines now. Finding 7 was not in the round's list.
- Each new test fails under a matching mutation of the memory adapter or `keys.ts` (the
  reviewer's `await` between check and write included).
