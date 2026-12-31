# Codex model scores

Rule (human, 2026-12-31):

- Execute with `gpt-6-luna` (effort medium); heavy tickets with `gpt-6.2-sol` (effort low). What counts as heavy:
  `docs/ai-workflow.md` § Orchestrator rules. If luna's completion rate is low, use sol low for the rest too.
- Review with `gpt-6.2-sol` (effort medium).

A ticket **passes first time** when its gate and review pass with no fix round and no code fix by Claude. A block caused by the
environment (no network, no sockets) does not count. **Low** (threshold set by Claude): under 2 of 3 passing first time, judged
from 3 tickets on.

| Date       | Ticket | Model         | Effort  | Tokens | Passed first time | Note                                                    |
| ---------- | ------ | ------------- | ------- | ------ | ----------------- | ------------------------------------------------------- |
| 2026-12-30 | P5-29  | gpt-6.3-astra | default | 114k   | no                | 1 fix round: one blocking bug, test gaps                |
| 2026-12-30 | P3-41  | gpt-6.3-astra | default | 14k    | not counted       | SDK not available offline                               |
| 2026-12-30 | P5-89  | gpt-6.3-astra | default | 25k    | yes               | spec only                                               |
| 2026-12-30 | P3-38  | gpt-6.3-astra | default | 46k    | yes               |                                                         |
| 2026-12-30 | P3-37c | gpt-6.3-astra | default | 54k    | yes               |                                                         |
| 2026-12-30 | P3-38b | gpt-6.3-astra | default | 52k    | no                | Claude removed one obsolete assertion outside its paths |
