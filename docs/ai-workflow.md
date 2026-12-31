# AI workflow

How work on Moneta is planned, executed, verified and handed off — by **any** AI agent (Claude,
Codex, Gemini, a local model) or a human, interchangeably.

The goal: an agent with zero memory of earlier sessions can open this repo, find the next ticket,
do it correctly, prove it is done, and leave enough notes for whoever comes next. No step depends
on a specific vendor, CLI or subscription.

---

## Principles

1. **The repo is the only memory.** Everything an agent needs is in `AGENTS.md`, `ROADMAP.md`,
   `docs/`, and the ticket file. Nothing lives only in a chat history. If a decision was made in a
   chat, it must be written into a ticket log or a spec before it counts.
2. **Roles, not vendors.** We talk about Planner / Executor / Reviewer and capability tiers. Which
   model fills a role is a config detail that changes every few months (see
   [Current model mapping](#current-model-mapping)).
3. **Done is machine-verifiable.** Every ticket lists the commands that prove it is done.
   `scripts/ai/gate.sh` is the referee — not the agent's own opinion of its work.
4. **Small tickets.** One ticket = one branch = one reviewable diff (target < ~400 changed lines,
   hard limit in the ticket's `max_diff_lines`). Small tickets are what make weaker models useful.
5. **Escalate, never degrade.** If the right tier is unavailable, the ticket waits. A weaker model
   is never given a ticket above its tier just because the stronger one is out of quota.
6. **Humans own `main`.** Automation may merge into the integration branch (`develop`) after an
   APPROVE review, `risk: high` included; only a human merges into `main`. A human reads
   `develop` before promoting it, and may revert any auto-merged ticket or auto-made decision
   (see [Autonomous decisions](#autonomous-decisions--when-the-human-does-not-answer)).
7. **Software first, hardware last.** Anything Claude can run and check itself (headless CLI,
   server in Docker, web in a browser, simulators, a software `DeviceKeyStore`) comes first.
   Tickets that need a physical device or a human action (e.g. P1a-01) are deferred to the end
   and never block other work; their software stand-ins must be enough to run the app end to end.

---

## Roles

| Role         | Does                                                                                          | Who can fill it                                                                |
| ------------ | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| **Planner**  | Turns a ROADMAP phase into tickets; re-splits blocked tickets; keeps the queue healthy        | Tier A only                                                                    |
| **Executor** | Implements exactly one ticket on its own branch, runs the gate, updates the ticket            | Any agent whose tier ≥ the ticket's `tier`                                     |
| **Reviewer** | Reviews a `review` ticket's diff against the ticket and the INVARIANTS in `AGENTS.md`         | Tier ≥ ticket tier. For `risk: high`: a **different vendor** than the executor |
| **Human**    | Answers `blocked` questions (or lets the decision protocol answer), merges `develop` → `main` | Liem                                                                           |

Using a different vendor as reviewer for high-risk work is deliberate: two models from the same
family tend to share blind spots.

---

## Capability tiers

| Tier  | Meaning                                     | Good for                                                                                        |
| ----- | ------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| **A** | Frontier model                              | Planning, anything touching crypto/auth/sync semantics, `risk: high`, reviewing high risk       |
| **B** | Strong coding model                         | Multi-file features with clear specs, `risk: low/medium`                                        |
| **C** | Local model (~24–35B, runs on 16–28GB VRAM) | Single-area, fully specified work: UI components, Zod schemas, new tests, lint/type fixes, docs |

### Routing — the minimum tier for a ticket

|            | risk: low | risk: medium | risk: high |
| ---------- | --------- | ------------ | ---------- |
| **size S** | C         | B            | A          |
| **size M** | B         | B            | A          |
| **size L** | B         | A            | A          |

The Planner writes the result into the ticket's `tier` field. A higher tier may always take a
lower-tier ticket.

### Size and risk

- **S** — one module or component, < ~150 lines. **M** — a few files in one package/app,
  < ~400 lines. **L** — crosses packages or needs careful sequencing; consider splitting first.
- **risk: high** — touches `packages/crypto`, auth, key rotation, the server schema (INVARIANT #1),
  sync ordering/idempotency, or anything where a bug silently leaks or loses data.
  **medium** — server endpoints and data paths outside the above. **low** — UI, docs, tooling,
  isolated pure functions with full tests.

---

## When a tier is unavailable (quota, outage, cost)

| Situation                         | What happens                                                                                      |
| --------------------------------- | ------------------------------------------------------------------------------------------------- |
| Tier A unavailable                | No new planning. Executors keep working through already-ready tickets. `risk: high` tickets wait. |
| Tier B unavailable                | Tier A may take B tickets if it has budget; otherwise they wait. Tier C keeps doing C tickets.    |
| Only tier C available             | C works through C tickets and chores (tests, docs, lint). Everything else waits.                  |
| Reviewer for a ticket unavailable | Ticket stays in `review`. Never merge an unreviewed `risk: high` ticket.                          |

The Planner's standing job is to keep **at least 5 `todo` tickets at tier C** whose dependencies
are done, so local models always have useful work when the paid tiers are exhausted.

---

## Ticket lifecycle

```
todo ──▶ in-progress ──▶ review ──▶ done
  ▲           │             │
  │           ▼             ▼
  └──────── blocked ◀───────┘   (question for the Planner or the human)
```

- Format and fields: [`tasks/README.md`](../tasks/README.md). Template: `tasks/_TEMPLATE.md`.
- Branch: `task/<ID>-<slug>`, created from the integration branch. One worktree per ticket when
  running in parallel: `git worktree add ../moneta-wt/<ID> -b task/<ID>-<slug> <integration>`.
- **Integration branch:** `develop` (synced with `main` on 2026-12-15). Cut task branches from it,
  merge finished tickets into it, and run the gate with `GATE_BASE=develop`. Only the human merges
  `develop` → `main`.
- An executor gets **3 attempts** at passing the gate. After the third failure it sets the ticket
  to `blocked`, writes what it tried in the Log, and stops. The Planner then re-splits the ticket or
  raises its tier.
- `review` → `done` only after (a) the gate passes on the final commit, (b) the reviewer approves,
  and (c) for `human_review: required`, the human approves — or, when the human has not answered,
  the reviewer's APPROVE stands in and the merge commit says so.

---

## Gates

```bash
scripts/ai/gate.sh tasks/P3-01-api-scaffold.md          # base = $GATE_BASE, else main
GATE_BASE=develop scripts/ai/gate.sh tasks/P3-01-...md   # once develop is the integration branch
GATE_SKIP_CHECKS=1 scripts/ai/gate.sh tasks/...md        # scope checks only (fast)
```

The gate fails if any of these is true:

1. A dependency in `depends_on` is not `done`.
2. A changed file is outside the ticket's `allowed_paths` (the ticket file itself and `ROADMAP.md`
   are always allowed).
3. A protected file changed: `AGENTS.md`, `CLAUDE.md`, `docs/**`, `packages/crypto/test/vectors.json`,
   `eslint.config.js`, `tsconfig.base.json`, `.github/**`, `scripts/ai/**`, `tasks/README.md`,
   `tasks/_TEMPLATE.md` — unless the ticket lists it in `allow_protected`.
4. An **existing** test file was modified or deleted (new test files are fine) — unless listed in
   `allow_protected`. Agents fix code to satisfy tests, not the other way round.
5. The diff adds `.skip(`, `.only(` or `eslint-disable` (no ticket can allow these — fix the code
   or block the ticket).
6. The diff exceeds `max_diff_lines` (lockfile and generated migration snapshots excluded).
7. `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test`, or any of the ticket's own
   `verify` commands fails.

Do not edit the gate to make a ticket pass. A gate that is wrong is a separate ticket.

---

## Session protocol — for any executor

Give any agent this prompt (fill in the ticket, or leave it out to let the agent pick):

```text
You are working in the Moneta repo. Read AGENTS.md, docs/ai-workflow.md and tasks/README.md.
Execute ticket tasks/<ID>-*.md following the "Session protocol" in docs/ai-workflow.md.
Only change files inside the ticket's allowed_paths. Run scripts/ai/gate.sh on the ticket
until it passes (max 3 attempts). Update the ticket, commit, and stop.
```

Steps:

1. Read `AGENTS.md`, this file, `tasks/README.md`, then the ticket and every file in its
   **Context** section.
2. **Pick** (if no ticket was given): `status: todo`, all `depends_on` are `done`, `tier` is at or
   below your own, lowest ID first. List candidates with
   `grep -H -E '^(status|tier|depends_on):' tasks/P*.md`.
3. **Claim:** create the branch, set `status: in-progress`, `claimed_by: <model name>`,
   `branch: <branch>`, commit `<ID>: claim`.
4. **Implement** within `allowed_paths`. Follow every INVARIANT in `AGENTS.md`.
5. **Gate:** run `scripts/ai/gate.sh <ticket>`. Fix and re-run. Increment `attempts` each run that
   fails. After 3 failures: `status: blocked`, log, commit, stop.
6. **Hand off:** tick the acceptance boxes you satisfied, set `status: review`, and append a Log
   entry: what you did, decisions you made and why, anything surprising, what the reviewer
   should look at. Tick the matching `ROADMAP.md` checkbox in the same commit (AGENTS.md rule).
7. Commit as `<ID>: <summary>`. **Stop.** Do not start another ticket unless told to.

If the spec is ambiguous or the ticket seems to require breaking an INVARIANT: set
`status: blocked`, write the question under **Open questions**, commit, stop. Never guess on
crypto, auth or the server schema — a wrong guess there cannot be fixed once users exist.

## Review protocol — for any reviewer

```text
Review ticket tasks/<ID>-*.md in the Moneta repo. Read AGENTS.md and the ticket.
Diff: git diff <integration>...task/<ID>-<slug>. Check every acceptance criterion and every
INVARIANT in AGENTS.md. Re-run scripts/ai/gate.sh. Append a "Review" entry to the ticket's Log:
APPROVE or CHANGES REQUESTED with concrete, numbered findings. Do not fix the code yourself.
```

On CHANGES REQUESTED the ticket goes back to `in-progress` (same branch, `attempts` reset to 0).

## Autonomous decisions — when the human does not answer

A ticket that is `blocked` on a design question, or a review that names "a decision for the
human", does not wait for ever. When the human has not answered by the next orchestrator run, the
orchestrator decides with this protocol and carries on. The human can overrule later; the
decision is written down so that is cheap.

**Small or weighed (human, 2026-12-22).** The orchestrator first sorts each question:

- **Small:** one option is clearly better or already recommended, and it can be changed later in code,
  spec or test data. The orchestrator picks it alone, with no agents, and writes a short entry in
  `tasks/QUESTIONS.md` § Decided without the human: the choice, one line why, "Revisit if: …".
- **Weighed:** the options trade real costs against each other with no clear winner, or a wrong choice
  could leak a key, weaken what a client verifies, or could not be undone after a release. Only these
  use the analysts and the judge below.
- **Business** questions (what the product allows or means to a user) go to the human.

Until the first official release there is no real data: a possible stored-data mistake is not a reason
to weigh a question. Pick one way; if it proves wrong, change it and delete the test data. INVARIANTS
and immutable vectors still hold. Saving tokens and time comes first in this phase.

For a weighed question:

1. **Frame the options.** Take the options from the ticket's Open questions or the review. Each
   question gets at least two concrete options, (A) and (B), with the exact rule text each would
   add. If only one option is written, the Planner writes the strongest alternative.
2. **Three independent analysts, in parallel**, read-only, each in a fresh context:
   - **Analyst A** assumes (A) is adopted and stress-tests it; **Analyst B** does the same for (B).
     Each reports: rule text; impact on clients, server, sync and already-made decisions; failure
     scenarios step by step (honest concurrency, offline and fresh devices, malicious server,
     member and admin); long-term data (years of records, the 90-day purge, re-sync from scratch,
     migrations, the vector freeze); cost (tickets, encodings, vectors); and a **premises list**,
     each premise with the spec `file:line` that supports it or marked UNVERIFIED.
   - **The judge** picks (A) or (B) on its own, without seeing the analysts, with the decisive
     failure scenario against the other option, residual risks, and its own premises list.
3. **Verify the premises — the orchestrator, not the analysts.** Open every cited `file:line` and
   check that it says what is claimed. A premise that is false or UNVERIFIED and decisive
   invalidates the conclusion built on it. Do not trust a majority: two analyses that rest on the
   same false premise count as zero.
4. **Choose**, in this order:
   1. Never an option that breaks an INVARIANT in `AGENTS.md` or changes an immutable test
      vector. If every option does, stop: that question stays `blocked` for the human.
   2. The option that stays safe against a malicious server and hostile input (INVARIANT #27).
   3. Then: no silent data loss, and convergence (every honest client reaches the same state).
   4. Then: reversibility — prefer what can be changed later without migrating stored data, and
      no new byte encoding when an equivalent rule needs none.
   5. Then: the smaller spec and code change.
      If the judge and the verified analyses agree, take that. If they disagree, the higher rule
      above decides; record the dissent.
5. **Record it.** Append a Log entry to the ticket headed
   `### <date> — <agent> — Planner (autonomous decision)`, with for each question: the choice,
   2–4 lines of reasoning, the premises checked (`file:line`), the rejected option and why, and
   "Revisit if: …". Add the question to `tasks/QUESTIONS.md` under "Decided without the human" so
   the human can scan every such decision in one place. Then set the ticket back to `todo` /
   `in-progress` and continue with the normal session protocol.

A human answer always wins over an autonomous decision, also after the fact: the Planner then
opens a ticket to change what was built on it.

## Planner protocol

Input: the next ROADMAP phase, `docs/`, and the Logs of finished tickets.

Each ticket the Planner writes must meet the **Definition of Ready**:

- [ ] `allowed_paths` is explicit and as narrow as possible
- [ ] `verify` lists concrete commands that fail today and pass when done
- [ ] Acceptance criteria are testable, not "works well"
- [ ] Every function, type guard or schema the ticket exports gets unit tests, however small the
      ticket, including the failure paths
- [ ] A ticket that adds a step to a flow spanning modules or packages extends that flow's e2e test
      (`packages/*/test/**/e2e/` now, `apps/cli` against a real server from Phase 5′)
- [ ] `depends_on` is complete; the ticket can be done without guessing what another ticket will do
- [ ] Context lists the exact spec sections to read
- [ ] `size`, `risk`, `tier`, `human_review` set using the tables above
- [ ] No open questions left (or the ticket is `blocked`, not `todo`)

The Planner never changes `docs/*.md` or INVARIANTS inside an executor ticket. A spec change is its
own `risk: high`, `human_review: required` ticket.

---

## Orchestrator rules (from the human)

Read before handing out any ticket. A new instruction from the human about how work is handed out is added here in the same
session, not only to an agent's private memory.

1. **Short sessions** (2026-12-30). One session hands out one batch, reviews and merges what comes back, writes the hand-off, and
   stops with a ready-to-paste message for a new session. It leaves no background job or timer running.
2. **Push after merge** (2026-12-30). After a merge into `develop` is checked, run `git push origin develop`; code kept on one
   machine can be lost. Never force-push. `main` stays with the human.
3. **Codex models** (2026-12-31), to save quota. Execute with `gpt-6-luna` at medium effort. A heavy ticket goes to
   `gpt-6.2-sol` at low effort: size L, or `risk: high` touching crypto, auth, sync or the server schema (Claude's reading of
   "heavy"). If luna's completion rate is low, use sol low for the rest too. Review with `gpt-6.2-sol` at medium effort. Always
   pass the model and effort explicitly, and record each ticket in `tasks/MODEL-SCORES.md`.
4. **Independent tickets** (2026-12-29). Hand out together only tickets that do not depend on each other or share files; keep
   review quick.
5. **Who decides** (2026-12-30). Claude decides technical and security questions, diff size limits included, and records them in
   `tasks/QUESTIONS.md`. For a security question it first asks ChatGPT (through Codex, read-only) and records both views. Only
   business questions go to the human.
6. **UI work** (2026-12-31) follows the Claude Design
   [Money App](https://claude.ai/code/artifact/4eabded7-726d-4ce9-bd40-aa1cdde41640); Codex cannot open it, so put what a ticket
   needs into the ticket. Report finished UI work as screenshots of several screens combined into few images, text still readable;
   one report may cover 2–3 or more tickets.
7. **Plain-language reports** (2026-12-31). Report progress in words the human understands: name what the work does ("calculating
   wallet balances"), not ticket ids; an id may follow the description when needed. Cover every area of the project: how far each
   got, what is stuck, what comes next.

---

## Automation (optional)

Everything above works by hand: open any AI tool in the repo and paste the session prompt. To run
unattended, use a **deterministic orchestrator script — not an LLM** — that loops:

```
pick ready ticket → create worktree → run executor CLI with the session prompt
  → gate.sh → run reviewer CLI with the review prompt → merge to integration (if allowed) → next
```

Executors are adapters: a command template per tool (`<cli> <flags> "<prompt>"`) plus the tier it
counts as. When a CLI reports a usage/rate limit, the orchestrator marks that tool as cooling down
until its reset time and routes per the [unavailable table](#when-a-tier-is-unavailable-quota-outage-cost).
Swapping or adding a vendor is a config change, never a workflow change.

---

## Current model mapping

_Update this table when models or subscriptions change. Nothing else in this file should need to
change._

| Tier | Current options (2026-12)                                                              | Notes                                                                                                                        |
| ---- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| A    | Claude (Pro subscription), top GPT/Codex model                                         | Claude Pro: plan in interactive sessions; headless `claude -p` draws on a small separate monthly credit, keep it for reviews |
| B    | Codex (ChatGPT Plus), Gemini, Claude Sonnet-class                                      |                                                                                                                              |
| C    | Local: Qwen3-Coder-30B-A3B, Qwen3.6/3.8-27B, Devstral 24B on RTX 5070 Ti + 4070 (28GB) | Use with Aider / opencode / any OpenAI-compatible agent                                                                      |
