# Codex model scores

Rule (human, 2026-12-31):

- Execute with `gpt-6-luna` (effort medium); heavy tickets with `gpt-6.2-sol` (effort low). What counts as heavy:
  `docs/ai-workflow.md` § Orchestrator rules. If luna's completion rate is low, use sol low for the rest too.
- Review with `gpt-6.2-sol` (effort medium).

A ticket **passes first time** when its gate and review pass with no fix round and no code fix by Claude. A block caused by the
environment (no network, no sockets) does not count. **Low** (threshold set by Claude): under 2 of 3 passing first time, judged
from 3 tickets on.

| Date       | Ticket | Model         | Effort  | Tokens | Passed first time | Note                                                                       |
| ---------- | ------ | ------------- | ------- | ------ | ----------------- | -------------------------------------------------------------------------- |
| 2026-12-30 | P5-29  | gpt-6.3-astra | default | 114k   | no                | 1 fix round: one blocking bug, test gaps                                   |
| 2026-12-30 | P3-41  | gpt-6.3-astra | default | 14k    | not counted       | SDK not available offline                                                  |
| 2026-12-30 | P5-89  | gpt-6.3-astra | default | 25k    | yes               | spec only                                                                  |
| 2026-12-30 | P3-38  | gpt-6.3-astra | default | 46k    | yes               |                                                                            |
| 2026-12-30 | P3-37c | gpt-6.3-astra | default | 54k    | yes               |                                                                            |
| 2026-12-30 | P3-38b | gpt-6.3-astra | default | 52k    | no                | Claude removed one obsolete assertion outside its paths                    |
| 2026-12-31 | P5-33  | gpt-6.2-sol   | low     | 70k    | no                | stopped after reading, nothing written                                     |
| 2026-12-31 | P5-101 | gpt-6.2-sol   | low     | 330k   | no                | 2 runs: a scope question, then stopped after reading                       |
| 2026-12-31 | P5-101 | gpt-6-luna    | medium  | 4.6M   | no                | code right, acceptance tests missing: 1 fix round                          |
| 2026-12-31 | P3-41  | gpt-6.2-sol   | low     | 20k    | no                | fix round; stopped at once, 4 tries                                        |
| 2026-12-31 | P3-41  | gpt-6-luna    | medium  | 1.2M   | no                | fix round; Claude asked for one more (swallowed error, test gaps)          |
| 2027-01-01 | P5-30  | gpt-6-luna    | medium  | -      | no                | takeover fix ok; test gaps, last one closed by Claude                      |
| 2027-01-01 | P5-33  | gpt-6-luna    | medium  | -      | no                | 4 review rounds: 2 real bugs, many untested guards                         |
| 2027-01-01 | P5-84  | gpt-6-luna    | medium  | -      | no                | 5 review rounds: 3 real bugs, untested guards                              |
| 2027-01-01 | P3-54  | gpt-6-luna    | medium  | -      | no                | old export lists outside its paths; 1 review round for test gaps           |
| 2027-01-02 | P3-64  | gpt-6-luna    | medium  | -      | yes               |                                                                            |
| 2027-01-02 | P3-59  | gpt-6-luna    | medium  | -      | no                | pg parameter types, 1 fix round, last test added by Claude                 |
| 2027-01-02 | P5-103 | gpt-6.2-sol   | low/med | -      | no                | several runs stopped early; tests came at medium; 2 review fixes by Claude |
| 2027-01-02 | P5-100 | gpt-6.2-sol   | medium  | -      | no                | done in one run; 1 review fix (weakened conflict test) by Claude           |
