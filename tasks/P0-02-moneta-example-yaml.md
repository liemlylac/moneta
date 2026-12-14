---
id: P0-02
title: Replace .env.example with moneta.example.yaml
phase: 0
status: in-progress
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

- [ ] Every top-level key of the full example in `docs/configuration.md` appears in
      `moneta.example.yaml`
- [ ] No secret value is inline; secrets use `_path` keys
- [ ] `grep -rn 'env.example' --exclude-dir=node_modules --exclude-dir=docs .` finds nothing
- [ ] `scripts/ai/gate.sh tasks/P0-02-moneta-example-yaml.md` passes

## Out of scope

- Config loading code (Phase 3a)
- Changing `docs/configuration.md`

## Open questions

_None._

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 0).
