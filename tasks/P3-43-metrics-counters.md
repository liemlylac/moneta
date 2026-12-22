---
id: P3-43
title: In-process metrics counters with closed names and labels
phase: 3
status: done
size: S
risk: low
tier: B
human_review: optional
depends_on: [P3-16]
allowed_paths:
  - apps/api/src/metrics/*
  - apps/api/test/metrics.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/metrics.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 200
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P3-43-metrics-counters
attempts: 1
---

## Goal

INVARIANT #3 allows no log line with a status, route or outbound purpose, so these are counted
instead. A small in-memory counter registry that later tickets use.

## Context

Read before starting:

- `AGENTS.md` — INVARIANT #3
- `docs/configuration.md` § `observability` (`metrics.*`), `docs/server.md` § Outbound requests (as amended by P2b-05a)

## Requirements

1. `counters.ts`: closed counter names and typed labels: `outbound_requests_total{purpose, entry,
status}` (`entry` = the matched allow-list entry, never a host; `status` = `2xx`..`5xx` or
   `error`), `outbound_refused_total{purpose, reason}`, `http_requests_total{status}` (status class),
   `storage_errors_total{kind}`, `error_reports_dropped_total`. `increment` and `snapshot`; each
   registry instance is independent.
2. `metrics.module.ts`: a `METRICS` token and a global `MetricsModule.forRoot(registry)`; the boot
   (P3-30) creates one registry and passes the module to `createApp({ modules })`.
3. `registerRequestCounter(app, registry)`: a Fastify `onResponse` hook counting the status class only.

## Acceptance criteria

- [x] Counts per label set; two registries are isolated; `snapshot` cannot mutate the registry
- [x] An unknown name or a wrong label does not typecheck (`@ts-expect-error`) and is ignored at runtime
- [x] A request with a secret in path and query changes only the status-class counter and logs nothing
- [x] Every export of this ticket has a test, failure paths included
- [x] `scripts/ai/gate.sh tasks/P3-43-metrics-counters.md` passes

## Out of scope

- A Prometheus endpoint or any exporter (Phase 10)

## Open questions

_None._

## Log

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Created for review finding 6 (metrics replace the access and outbound log lines).

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Readings: closed reasons are P3-26's six plus `path_not_allowed` and `blocked_address`; purposes include `error_reporting` (P3-41 may not edit `metrics/*`); storage kinds are P3-31's; HTTP status also allows `1xx`. `entry` is any string without `/?#@` or spaces: the registry has no configured list, so P3-27 must pass only P3-26's `entry`. P3-30 writes `registerRequestCounter(app)`; this ticket's `(app, registry)` was followed.

### 2026-12-22 — Claude Sonnet 5.6 — Reviewer

APPROVE at `9e7a438`; orchestrator confirmed and fixed the vacuous snapshot assertion. Edge case: EC-173.
