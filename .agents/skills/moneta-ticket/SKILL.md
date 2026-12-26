---
name: moneta-ticket
description: Execute or fix one Moneta ticket (tasks/<ID>-*.md) - code, tests, hand-off - with few tool calls. Use for every execute or fix job in this repo, by any AI agent.
---

# Execute or fix a Moneta ticket

`AGENTS.md` is normally already in your context: do not print it again. This file replaces reading `docs/ai-workflow.md`,
`tasks/README.md` and `scripts/ai/gate.sh`. Every call re-sends the whole conversation, so batch what you can.

## 1. Brief (1-3 calls)

```bash
python3 .agents/skills/moneta-ticket/scripts/brief.py tasks/<ID>-<slug>.md
python3 .agents/skills/moneta-ticket/scripts/brief.py tasks/<ID>-<slug>.md --spec 2,4
```

The first call prints the ticket, a numbered map of its spec sections, and for each dependency its goal, decisions, exports
and last executor log. Then print the sections you need (at most about 35k characters a call), and in one more call the source
files you will call or change plus one neighbouring test file for its fixtures. Do not read the source of the scripts. Search `tasks/EDGE-CASES.md` and
`tasks/QUESTIONS.md` with `rg`; never print them whole. In a fix round read the findings and the files they name, not the specs again.

## 2. Contract check, before writing code

Go through the requirements once and ask of each:

- Can it be met inside `allowed_paths` with the ports and exports that exist? Does a needed value reach this code?
- Do the ticket and the spec say the same? Specs win over older tickets.
- Is there a state the storage or the input cannot tell apart (never written / lost, absent / withheld)?

If a crypto, signing or verification rule is open, or an INVARIANT would break: stop now. Set `status: blocked` and list
**all** open questions at once, each with options (A) and (B), their rule text, and the one you recommend. A blocked ticket costs
little here and a lot after the code is written. Any other small ambiguity: take the most conservative reading, log it, go on.

## 3. Code

- Smallest change that meets the requirements; follow the neighbouring file's style; no comments that repeat the code.
- Watch `max_diff_lines` from the start: tests are usually 50-60% of the diff. If the full tests do not fit, say so in the
  Log; never drop a test to fit.
- Edit in place. Do not print a file again after writing it.

## 4. Tests that hold

One review in three sent a ticket back, most often because a broken line passed the tests. Before you finish, name for each
guard, comparison and branch you wrote the test that fails without it, then break the 3-5 riskiest lines, see a test fail, restore.

| Code                      | The test it needs                                                                                    |
| ------------------------- | ---------------------------------------------------------------------------------------------------- |
| Signed or encrypted bytes | Expected bytes built by hand from `lp()` / `u32be`; swapping two fields or dropping a label fails    |
| Lookup by id              | A second user, device or space with the same id or a near match; assert nothing leaks across         |
| Bounds, max, cut-offs     | The value at, just below and just above; for a max, feed the higher value first                      |
| Check, then write         | Concurrent calls and a pause between the check and the write; assert one winner and the stored state |
| Refusal                   | The error code **and** that nothing was stored, for each reason to refuse                            |
| Untrusted input           | One bad item among good ones: it is rejected alone and the rest still applies (INVARIANT #27)        |
| Retry or crash            | Fail between steps, run again: no counter reused, no duplicate                                       |
| Port adapter              | The shared conformance suite, run against a deliberately broken adapter as well                      |

Assert values, not only `toThrow()` or lengths. A test whose input already fails for another reason proves nothing.
Use existing fixtures from `test/support`; reach the code through its real entry point.

## 5. Check

```bash
python3 .agents/skills/moneta-ticket/scripts/check.py tasks/<ID>-<slug>.md --quick   # while working
python3 .agents/skills/moneta-ticket/scripts/check.py tasks/<ID>-<slug>.md           # once, at the end
```

It runs scope, eslint, prettier, typecheck, tests and the ticket's `verify` commands for the packages you touched, and prints
only failures. Tests that need a socket are marked "sandbox, not yours": ignore them, do not investigate. Do not run
`scripts/ai/gate.sh` when your sandbox blocks sockets; whoever commits runs it outside. Three failed final checks: `blocked`.

## 6. Hand off (1 call)

In one edit: `status: review`, tick the acceptance boxes you proved (leave the gate box to whoever runs the gate), tick the
ROADMAP box if `roadmap` names one, and append a Log entry of at most 20 lines: what changed, spec readings you made, which
lines you broke to test the tests, what was not run. Then commit as `<ID>: <summary>` with your model's trailer (AGENTS.md), or,
if you cannot write to `.git`, end with the proposed message. Keep the final answer under 10 lines.
