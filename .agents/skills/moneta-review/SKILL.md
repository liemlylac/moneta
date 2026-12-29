---
name: moneta-review
description: Review one Moneta ticket's diff against its ticket, the specs and the INVARIANTS, with few tool calls. Use for every review or re-review job in this repo, by any AI agent.
---

# Review a Moneta ticket

`AGENTS.md` is normally already in your context: do not print it again. This file replaces reading `docs/ai-workflow.md` and
`scripts/ai/gate.sh`. Do not edit the ticket, fix code or commit.

1. **Read (2-4 calls).** `python3 .agents/skills/moneta-ticket/scripts/brief.py tasks/<ID>-<slug>.md`, then
   `git diff develop...HEAD -- ':!tasks'` with `git diff --stat`, then only the spec sections the diff depends on (`--spec N,M`).
   Open a full source file only when the diff does not show enough.
2. **Judge the code** against the spec text, not the executor's Log: every acceptance criterion, the INVARIANTS that apply,
   a malicious server and hostile input, concurrent calls and retries, bytes that are stored or signed, each spec reading in the Log.
3. **Judge the tests by breaking the code.** Pick the 8-12 lines where a mistake would leak, lose or accept something. Write one
   script that applies each mutation, runs only the related test file, restores the file and prints one line per mutation.
   Report survivors only if a real mistake there would matter.
4. **Check once:** `python3 .agents/skills/moneta-ticket/scripts/check.py tasks/<ID>-<slug>.md`. Tests that need a socket or
   Docker are not a finding; the full gate runs outside before the merge.
5. **Re-review:** read only the delta since the last reviewed SHA and the earlier findings; repeat the mutations that survived.

**Blocking** (CHANGES REQUESTED): a broken INVARIANT, silent data loss, a silent key leak, acting on unverified data, a missed
acceptance criterion, or a test gap that would hide one of these. Everything else is an EDGE CASE (visible when hit) or a nit:
list it, it does not block. List **all** findings in this round, not the first few.

Report: first line exactly `VERDICT: APPROVE` or `VERDICT: CHANGES REQUESTED`, the reviewed SHA, numbered findings (file:line,
severity, failure scenario, fix), edge cases, decisions needed, and a 3-6 line Log entry. No praise, no list of what passed.
