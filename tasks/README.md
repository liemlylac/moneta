# tasks/

One file per ticket. The ticket file is the **only** place a ticket's state, decisions and
hand-off notes live — any agent can resume a ticket by reading it. Process:
[`docs/ai-workflow.md`](../docs/ai-workflow.md).

## Naming

`P<phase>-<nn>-<slug>.md`, e.g. `P3-04-auth-register-login.md`. IDs are never reused; a ticket
that is split keeps its file (status `done`, log says "split into …") and the parts get new IDs.

## See the board

```bash
grep -H -E '^(status|tier|depends_on):' tasks/P*.md      # everything
grep -l '^status: todo' tasks/P*.md                        # what's open
```

There is deliberately no separate board file: a second copy of the state drifts.

## Frontmatter

Unquoted values, one key per line, lists either inline `[a, b]` or as `  - item` lines
(`scripts/ai/gate.sh` parses this with a small awk reader — keep it simple).

| Field             | Values                                         | Set by          |
| ----------------- | ---------------------------------------------- | --------------- |
| `id`              | `P3-04`                                        | Planner         |
| `title`           | short imperative                               | Planner         |
| `phase`           | ROADMAP phase number                           | Planner         |
| `status`          | `todo` `in-progress` `review` `done` `blocked` | whoever acts    |
| `size`            | `S` `M` `L`                                    | Planner         |
| `risk`            | `low` `medium` `high`                          | Planner         |
| `tier`            | `A` `B` `C` — minimum tier allowed to execute  | Planner         |
| `human_review`    | `required` `optional`                          | Planner         |
| `depends_on`      | ticket IDs                                     | Planner         |
| `allowed_paths`   | globs; `*` also matches `/`                    | Planner         |
| `allow_protected` | protected paths this ticket may touch (rare)   | Planner / human |
| `verify`          | shell commands, run from repo root             | Planner         |
| `max_diff_lines`  | integer, default 600                           | Planner         |
| `roadmap`         | ROADMAP checkbox text this ticket completes    | Planner         |
| `claimed_by`      | model/agent name                               | Executor        |
| `branch`          | `task/<ID>-<slug>`                             | Executor        |
| `attempts`        | failed gate runs on the current round          | Executor        |

## Body sections

`Goal` · `Context` · `Requirements` · `Acceptance criteria` · `Out of scope` · `Open questions` ·
`Log`. The Log is append-only: newest entry at the bottom, each starting with
`### <date> — <agent> — <role>`.
