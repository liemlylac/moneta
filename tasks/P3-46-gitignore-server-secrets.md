---
id: P3-46
title: Ignore moneta.yaml and secrets/ in git
phase: 3
status: review
size: S
risk: low
tier: C
human_review: optional
depends_on: [P3-20]
allowed_paths:
  - .gitignore
allow_protected: []
verify:
  - git check-ignore -q moneta.yaml
  - git check-ignore -q secrets/db_password
  - test -z "$(git check-ignore moneta.example.yaml)"
max_diff_lines: 40
roadmap: []
claimed_by: Claude Sonnet 5.6
branch: task/P3-46-gitignore-server-secrets
attempts: 0
---

## Goal

A self-hoster who follows the README in a clone cannot commit a real config or secret file.

## Context

- `AGENTS.md` INVARIANT #25; `moneta.example.yaml` (secret paths are relative, `secrets/...`)

## Requirements

1. Ignore `/moneta.yaml` and `/secrets/` at the repo root only; no source directory may match.

## Acceptance criteria

- [x] The three `verify` commands pass
- [ ] `git ls-files -ci --exclude-standard` prints nothing (no tracked file becomes ignored)
- [x] `scripts/ai/gate.sh tasks/P3-46-gitignore-server-secrets.md` passes

## Out of scope

- Any other ignore rule

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.6 — Planner

From the P3-20 review.

### 2026-12-22 — Claude Sonnet 5.6 — Executor

Added root-only `/moneta.yaml` and `/secrets/` rules; `apps/api/secrets/` and `apps/api/moneta.yaml`
stay unignored. The `ls-files` box is left unticked: the command already prints five tracked `.idea/`
files on `develop` (matched by the existing `.idea/` rule). The new rules add none. Removing that is
out of scope here.
