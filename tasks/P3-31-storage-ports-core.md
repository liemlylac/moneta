---
id: P3-31
title: Storage ports core: errors, ServerMeta, Lookups, Outbox, in-memory adapter, conformance harness
phase: 3
status: in-progress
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
max_diff_lines: 700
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

- [ ] `memory.test.ts` runs every suite against the memory adapter
- [ ] Failure paths: duplicate `insertIfAbsent`, `delete` with the wrong `expectedUserId`, `ack` of an unknown id (idempotent), invalid canonical ids rejected by the branded constructors
- [ ] A test proves two `createMemoryStorage()` instances are isolated
- [ ] No file under `apps/api/src` outside `storage/` imports from `storage/memory`; domain code imports only `storage/index.ts`
- [ ] `StorageModule.forRoot(storage)` makes `@Inject(STORAGE)` resolve to that storage
- [ ] A fresh `createStorageRegistry()` rejects every driver with the typed "not registered" error;
      a factory registered on it receives `roles` and `mayMigrate` unchanged. No test asserts that
      the default registry lacks `postgres`
- [ ] Every function, class and schema this ticket exports has a unit test, failure paths included
- [ ] `scripts/ai/gate.sh tasks/P3-31-storage-ports-core.md` passes

## Out of scope

- Ports that need record, auth or key shapes (P3-33, P3-34, P3-35)
- Postgres (P3-36..P3-38), BullMQ and Redis
- The `server_name` start check and creating the storage at boot (P3-32)

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3b. `human_review: required`: these interfaces are the contract every
later adapter and domain ticket depends on.

### 2026-12-22 — Claude — Planner (review round 1)

`createStorage` now takes the role name and returns a handle with `close()`; added `StorageModule` / `STORAGE`. The ROADMAP box 3b is ticked by P3-38, the last ticket of the group.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 11: the "not registered" test uses an isolated empty registry, so P3-37 need not edit it;
the factory receives the enabled roles and an explicit `mayMigrate`.
