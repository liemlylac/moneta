---
id: P3-17
title: Config core: YAML load and merge, durations, sizes, secret paths, server/instance/outbound sections
phase: 3
status: in-progress
size: M
risk: medium
tier: B
human_review: optional
depends_on: [P3-16, P3-44, P4-01]
allowed_paths:
  - apps/api/package.json
  - apps/api/src/config/load.ts
  - apps/api/src/config/units.ts
  - apps/api/src/config/secrets.ts
  - apps/api/src/config/errors.ts
  - apps/api/src/config/sections/server.ts
  - apps/api/src/config/sections/instance.ts
  - apps/api/src/config/sections/outbound.ts
  - apps/api/src/config/sections/tasks.ts
  - apps/api/test/config/load.test.ts
  - apps/api/test/config/units.test.ts
  - apps/api/test/config/secrets.test.ts
  - apps/api/test/config/core-sections.test.ts
  - pnpm-lock.yaml
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/config --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 600
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P3-17-config-core
attempts: 0
---

## Goal

The machinery every config section uses, plus the sections 3a itself needs: `server`, the
per-instance file, `outbound`, and `tasks`/`cors`. The process refuses a bad config with the key
path in the message and never prints a secret value.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #3, #25; Code conventions (Zod at every boundary)
- `docs/configuration.md` § Conventions, § `server`, § `outbound`, § `tasks`, `cors`, § Per-instance file
- `docs/server.md` § Configuration (D19), § Declaring which instance does what, § Outbound requests
- `docs/identity-and-auth.md` § Discovery and self-hosting (`server_name` form)
- `docs/crypto-spec.md` § Field types (`server_name` canonical form: lowercase ASCII host, IDNA
  A-labels, `:port` only when not 443)
- `moneta.example.yaml`
- Research first: compare how existing servers load layered YAML with typed validation (for
  example Synapse's `--config-path` merge, Conduit, Zod-based loaders) and record the choice in the Log.

## Requirements

1. `units.ts`: `parseDuration` (`500ms 30s 5m 1h 7d 4w`, `infinity` only where a section allows
   it) and `parseSize` (`512K 50M 1G`), exposed as Zod schemas `duration()` / `size()`; reject
   floats-with-units, negative values, unknown suffixes.
2. `load.ts`: `readConfigFiles(paths)` reads YAML (safe schema, no custom tags), merges files in
   order with later keys overriding earlier ones key by key (objects merge, arrays and scalars
   replace). Returns the raw merged object only; validation is P3-20.
3. `secrets.ts`: `resolveSecretPaths(raw, declaredPaths)` — declared paths may contain `[]` (every array
   element) and `*` (every map entry); for each declared key
   (`password` → `password_path`) read the file, trim one trailing newline, put the value under
   the base key; both inline and `_path` set is an error; an unreadable file is an error naming
   the key path. `signing_key_path` and `opaque_server_setup_path` are NOT resolved: they point
   at files the server may create (declare this in the code through the list, not a regex).
4. `errors.ts`: `ConfigError` whose message lists each failing key as a dotted path with the
   reason, and never the value of a secret-bearing key. A YAML syntax error is reported as file, line,
   column and the parser's error code only, never its message or code frame (test: a syntax error on
   the line after a password).
5. Sections as Zod `.strict()` schemas with the defaults of the docs: `server` (every key of
   `docs/configuration.md § server`; `server_name` canonicalised and validated as above;
   `public_base_url` defaults to `https://<server_name>` and must be `https:`), `instance`
   (`name`, `roles` of `all | generic | sync | messages | realtime | media | keys | background |
federation_reader | federation_sender`, `listen`, `heartbeat_interval`, `logging`), `outbound`
   (purposes `pusher`, `federation`, `sso`, `captcha`; each `allow`, `allow_private_networks`,
   `timeout`; top-level `proxy` and `blocked_ip_ranges` that can extend but never shrink the
   built-in list — the built-in list itself is a constant exported here), `tasks`
   (`task name → instance names`, `tasks_concurrency`), `cors` (`allowed_origins`).
6. Each section file also exports its `*_path` declarations for `resolveSecretPaths`.

## Acceptance criteria

- [ ] Duration and size parsers: every accepted form, every rejected form, `infinity` gating
- [ ] Two files merge key by key; a later empty array replaces an earlier non-empty one
- [ ] Inline secret + `_path` secret together fails; missing file fails; the error text contains
      the key path and not the secret value
- [ ] Unknown key in any section fails with its dotted path; `server_name` `Example.COM` is
      canonicalised, `example.com:443` becomes `example.com`, a path, a scheme or userinfo is
      rejected (no other restriction: the spec does not ban `localhost` or an IP literal, so a
      local or CI server may use them)
- [ ] `outbound.blocked_ip_ranges` given by the operator only adds ranges
- [ ] Every function, class and schema this ticket exports has a unit test, failure paths included
- [ ] `scripts/ai/gate.sh tasks/P3-17-config-core.md` passes

## Out of scope

- The other sections (P3-18, P3-19) and the root schema, the `loadConfig()` entry point and the
  example file (P3-20)
- `SIGHUP` reload: sections may note which keys are reloadable in a comment-free field list later; not built here
- Reading any environment variable (INVARIANT #25)

## Open questions

_None._

## Decisions

- `docs/server.md` shows `server_name` at the top level of `moneta.yaml`, `docs/configuration.md`
  and `moneta.example.yaml` nest it under `server:`. Planner default (recorded in
  `tasks/QUESTIONS.md`, plan-3): follow `configuration.md`, the reference for every key. Option B
  would flatten it; the change is confined to the root schema in P3-20.
- Revisit if: the human wants the flat form, or `docs/server.md` is corrected instead.

## Log

### 2026-12-22 — Claude — Planner

Created from ROADMAP Phase 3a.

### 2026-12-22 — Claude — Planner (review round 1)

Dropped the `localhost` / IP-literal rejection for `server_name` (not in the spec). The `server_name` placement question became a recorded decision.

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Finding 8: after P4-01, which also changes `pnpm-lock.yaml`.
