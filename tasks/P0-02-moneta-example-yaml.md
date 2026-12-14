---
id: P0-02
title: Replace .env.example with moneta.example.yaml
phase: 0
status: done
size: S
risk: low
tier: C
human_review: optional
depends_on: []
allowed_paths:
  - moneta.example.yaml
  - .env.example
  - README.md
  - docker-compose.yml
allow_protected: []
verify:
  - test -f moneta.example.yaml
  - test ! -f .env.example
  - pnpm format:check
max_diff_lines: 300
roadmap:
  - Replace `.env.example` with `moneta.example.yaml` (D19)
claimed_by: Claude Opus 5.5
branch: task/P0-02-moneta-example-yaml
attempts: 0
---

## Goal

Self-hosters see one YAML example that matches `docs/configuration.md`, instead of an env file
that contradicts INVARIANT #25.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/configuration.md` § Full example and § Conventions (`_path` secrets)
- `docs/server.md` § Configuration
- `.env.example` (to delete)

## Requirements

1. Create `moneta.example.yaml` from the full example in `docs/configuration.md`, values as
   placeholders, secrets as `*_path` keys.
2. Delete `.env.example`; update any reference to it in `README.md` or `docker-compose.yml`.

## Acceptance criteria

- [x] Every top-level key of the full example in `docs/configuration.md` appears in
      `moneta.example.yaml`
- [x] No secret value is inline; secrets use `_path` keys
- [x] `grep -rn 'env.example' --exclude-dir=node_modules --exclude-dir=docs .` finds nothing
- [x] `scripts/ai/gate.sh tasks/P0-02-moneta-example-yaml.md` passes

## Out of scope

- Config loading code (Phase 3a)
- Changing `docs/configuration.md`

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 0).

### 2026-12-14 — Claude Opus 5.5 — Executor

- `moneta.example.yaml` is the full example from `docs/configuration.md` verbatim, with a header
  pointing at the reference. All secrets there are already `*_path` keys.
- `.env.example` deleted; README getting-started copies the YAML instead.
- The acceptance grep still matches `ROADMAP.md` and ticket files, which only describe this change;
  no config or code references `.env.example` any more.
- Not done (outside `allowed_paths`): `moneta.yaml` is not yet in `.gitignore`. Suggest adding it
  with the Phase 3a scaffold so a real config with hostnames is never committed.
- Gate passes.

### 2026-12-14 — Claude Opus 5.5 — Planner

Merged into `main` with the human's OK (`tasks/QUESTIONS.md` Q11).
