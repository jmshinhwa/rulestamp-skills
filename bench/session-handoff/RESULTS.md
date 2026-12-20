# session-handoff — measured results

Date: 2026-12-20 (UTC). Data: our own Claude Code transcripts (`~/.claude/projects/*/*.jsonl`), read-only. Only counts leave the machine; no transcript text is in this repo.
Context size per API call = `input_tokens + cache_read_input_tokens + cache_creation_input_tokens` from each assistant message's `usage` field (what the model actually received). Handoff sizes = Anthropic `/v1/messages/count_tokens` (`claude-opus-5-5`).

## 1. How our long sessions grow (50 largest transcripts, files dated 2026-12-14 to 12-20 UTC; scan at ~20:20 UTC)
- API calls per session: median 69.
- Context at the first call: median **38,354** tokens (system prompt + tools + CLAUDE.md + the job brief).
- Context at the last call: median **212,290**; largest call per session: median 260,092, max 367,017.
- Auto-compaction: 10 events in 9 sessions. Each fired at **~364k–367k** tokens of context (median 365,007 on the call before); the first call after carried a median **47,681**.
- Tool output: Bash 70.3% of tool-result text, Read 22.1% (153 text reads + 394 image reads).
- Re-reading an unchanged file: **1 of 153** text reads; **38 of 394** image reads (screenshots opened again). Re-reads are not where our tokens go; command output and accumulated history are.

Re-running `scan_transcripts.py` later gives slightly different medians because live sessions keep growing (at ~20:57 UTC: last-call median 221,800, Bash 73.6%).

## 2. Five real sessions: end-of-session context vs. a handoff written with this skill
The five longest finished job sessions. For each, a HANDOFF.md was written with the template from that job's own facts (brief title, REPORT.md, files it edited, final state). The handoffs stay private (they name internal jobs); the sizes are below.

| session | API calls | auto-compactions | context at end | handoff (count_tokens) | next session first call = first-call base + handoff |
|---|---|---|---|---|---|
| Etsy product build + promo | 299 | 2 | 216,777 | 1,165 | 48,133 + 1,165 = 49,298 |
| city report-card videos | 214 | 1 | 217,052 | 914 | 38,955 + 914 = 39,869 |
| listing copy rewrite | 133 | 1 | 164,895 | 728 | 41,635 + 728 = 42,363 |
| invoice-reading test | 157 | 1 | 316,816 | 747 | 38,383 + 747 = 39,130 |
| site page + free-check fix | 188 | 1 | 154,574 | 677 | 40,224 + 677 = 40,901 |

- Handoffs: 677–1,165 tokens. A fresh session that reads only the handoff starts at 39k–49k tokens, against 155k–317k at the end of the same sessions.
- Against auto-compaction (median 47,681 after): the handoff start is in the same range or a little lower. The difference is not size; it is that the handoff is written at a chosen moment from git facts and the job's own report, survives `/clear` and a switch to another agent, and puts decisions and the exact next step in fixed places.
- All 5 sessions had already been auto-compacted at ~365k before they ended: the agent was working near the window limit for part of each job.

## Reproduce
```
python3 bench/session-handoff/scan_transcripts.py 50          # section 1 on your own transcripts
node skills/session-handoff/scripts/handoff.mjs --out HANDOFF.md
```
