---
id: P3-17
title: Config core: YAML load and merge, durations, sizes, secret paths, server/instance/outbound sections
phase: 3
status: done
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
max_diff_lines: 1400
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P3-17-config-core
attempts: 1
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

- [x] Duration and size parsers: every accepted form, every rejected form, `infinity` gating
- [x] Two files merge key by key; a later empty array replaces an earlier non-empty one
- [x] Inline secret + `_path` secret together fails; missing file fails; the error text contains
      the key path and not the secret value
- [x] Unknown key in any section fails with its dotted path; `server_name` `Example.COM` is
      canonicalised, `example.com:443` becomes `example.com`, a path, a scheme or userinfo is
      rejected (no other restriction: the spec does not ban `localhost` or an IP literal, so a
      local or CI server may use them)
- [x] `outbound.blocked_ip_ranges` given by the operator only adds ranges
- [x] Every function, class and schema this ticket exports has a unit test, failure paths included
- [x] `scripts/ai/gate.sh tasks/P3-17-config-core.md` passes

## Out of scope

- The other sections (P3-18, P3-19) and the root schema, the `loadConfig()` entry point and the
  example file (P3-20)
- `SIGHUP` reload: sections may note which keys are reloadable in a comment-free field list later; not built here
- Reading any environment variable (INVARIANT #25)

## Open questions

The work is complete and every gate check passes except diff size: 1229 lines against
`max_diff_lines: 600` (source about 530, tests about 610, `package.json` 4, this ticket file the rest). Trimming to 600 would
drop failure-path tests that the acceptance criteria require. Planner to choose:

- **(A)** Keep one ticket. Rule text: `max_diff_lines: 1400` (room for the review log). Then the gate passes on this commit.
- **(B)** Split, reusing this code. Rule text: "P3-17 = `errors.ts`, `units.ts`, `load.ts` and their
  tests (about 460 lines); P3-17b = `secrets.ts`, `sections/server.ts`, `sections/instance.ts` and
  their tests (about 455); P3-17c = `sections/outbound.ts`, `sections/tasks.ts` and their tests
  (about 230). `core-sections.test.ts` is split between 17b and 17c. P3-18, P3-19 and P3-19b depend
  on P3-17b; P3-20 depends on all three."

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

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Implemented all requirements. Blocked only on diff size (see Open questions). One gate run: all
checks pass except the size check. 23 hand-made mutations of the source were each caught by the
tests.

**YAML library** (chosen: `yaml` 2.9.1, ISC, no dependencies; behaviour read from installed source):

|                | `yaml` 2.9.1                                                                       | `js-yaml` (MIT)                                           |
| -------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Errors         | stable `code` + offset; the message gets a code frame unless `prettyErrors: false` | 4.3.1: message carries `reason` text and a source snippet |
| Duplicate keys | error by default                                                                   | error by default                                          |
| Alias bombs    | `maxAliasCount` 100 by default                                                     | 5.x docs: `maxAliases` unlimited by default               |
| Booleans       | 1.2 core by default; explicit `schema: core` also holds against `%YAML 1.1`        | 5.x docs: core by default, 1.1 schema opt-in              |

js-yaml 5.6.1 was checked through its current docs only; npm showed both packages maintained
(releases in 2026). `zod` 3 matches `@moneta/schema`.

**Layered config elsewhere:** Synapse merges `--config-path` files shallowly (`dict.update`, a later
file replaces a whole section) and validates per section by hand. conduwuit uses figment (TOML plus
environment variables) and ignores unknown keys. Moneta follows its own spec: deep merge, strict
schemas, no environment.

**Leak paths found in the parser**, all covered by tests: unresolved aliases throw with the alias
text (`password: *abc` would print `abc`); an unquoted `!abc` value silently becomes `""` with only
a warning; a self-referencing alias builds a cyclic object. Warnings and both alias cases are errors
here, reported as code and position only. Zod's enum message includes the received value and is
replaced.

**Own spec readings** (reviewer please check):

1. `outbound.pusher.allow` defaults to `[]`, as do the other purposes. `server.md` shows the official
   pusher host, but INVARIANT #25 keeps deployment identifiers out of code. The `sso` and `captcha`
   provider hosts are for the tickets that configure providers.
2. `server_name` rejects IPv6 literals, `_`, empty labels and a trailing dot: `packages/crypto`
   (`SERVER_NAME` in `identity.ts`) cannot verify identities with them. IPv4 and `localhost` pass.
   IPv6 is the one case where this is narrower than "no other restriction".
3. `tasks_concurrency` is a top-level key (inside `tasks` it would read as a task name).
4. Sizes are binary (`1K` = 1024). Durations parse to milliseconds.
5. A `null` on either side of `key` / `key_path` counts as unset. An empty secret file yields `""`;
   P3-18 should require non-empty secrets in its schemas.
6. In a merge, `null` and arrays replace; an empty file contributes nothing.
7. `instance.listen.mode` must be a quoted octal string (YAML 1.2 reads `0660` as 660).
8. `old_signing_keys.*.expired_at` is an ISO 8601 string.
9. `cors.allowed_origins` entries are only checked non-empty.
10. An unknown key that does not look like a key (`password:secret`) is printed as
    `<malformed key>`.

For the outbound client ticket: the built-in list has no IPv4-mapped or `64:ff9b::/96` range, so the
client must check the embedded IPv4 address itself.

### 2026-12-22 — Claude Opus 5.6 — Planner (autonomous decision)

Open question → **(A)**, `max_diff_lines` 600 → 1 400. The source is ~530 lines in eight small
modules; the rest is the failure-path tests the ticket asks for. B splits finished, green code into three
branches and adds dependencies for no gain in review. Not a design question, so no analyst round.
Reading 2 confirmed: `server_name` refuses IPv6 literals, since `packages/crypto` cannot verify an identity
with one; this fails at start, visibly. Revisit if: an operator needs an IPv6-literal server.

### 2026-12-22 — Claude Sonnet 5.6 — Reviewer

CHANGES REQUESTED at `d4f3807`: `yaml` 2.9.1 prints every token, inline secrets included, to stdout when
`LOG_STREAM` or `LOG_TOKENS` is set (INVARIANT #3). Edge cases: a comma-split secret echoed as an unknown
key; numeric `server_name` rewritten to an IPv4 address; `__proto__` record keys dropped; loose
`public_base_url`. Defaults, merge, `_path`, units and blocked ranges verified.

### 2026-12-22 — Claude Opus 5.6 — Fix

Confirmed in the installed source (`composer.js:139`, `parser.js:178`; no option turns it off). `load.ts`
deletes both variables before parsing; it reads no setting from them (INVARIANT #25). Also fixed: a key
without a value is refused by position, never by name, and a name that becomes an IPv4 address only
through URL parsing is refused, because `server_name` is permanent. The rest is EC-174.

### 2026-12-22 — Claude Sonnet 5.6 — Reviewer

APPROVE at `deaca54` (fix delta). Remaining edge cases: EC-174.
