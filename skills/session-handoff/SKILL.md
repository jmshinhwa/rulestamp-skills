---
name: session-handoff
description: Before /clear, /compact, a context-limit warning, a crash risk or a switch to another agent (Codex, Cursor, a teammate), write a one-page HANDOFF.md from git facts (goal, what was done and how it was checked, decisions with reasons, exact next step, open questions, commands that worked) so the next session starts from ~1k tokens of facts instead of a 150k–300k token history. Use when a session is long, a task spans days, or work moves between agents.
license: MIT
metadata:
  author: Rulestamp
  version: "1.0.0"
---
# Session Handoff

Long sessions end in one of three ways: the context fills and gets auto-compacted, the user clears it, or the work moves to another tool. In all three the next agent knows only what was written down. Write it down on purpose, from facts, while you still remember why.

## When to use
- Before `/clear` or `/compact`, or when the agent warns that the context is nearly full.
- At a natural boundary: a feature works, a test suite is green, a deploy is checked.
- Before handing work to another agent or person, or stopping for the day.
- At the start of a session: if `HANDOFF.md` exists, read it first and nothing else until the next step needs it.

## Steps (outgoing session)
1. Gather facts, don't recall them:
   `node <this-skill-dir>/scripts/handoff.mjs --out HANDOFF.md`
   Options: `--since "3 hours ago"` or `--since main` (commits to list) · `--failed "<cmd>" --rerun` (re-run the still-failing command and keep its last 15 lines).
   It writes the template plus a facts block: branch, HEAD, ahead/behind, `git status`, `git diff --stat`, recent commits, TODO/FIXME you added, stashes.
2. Fill every `<...>` yourself, short:
   - **Goal** — the user's words, copied, one line.
   - **Done** — each item with how it was checked (test name, command, URL + status). Unchecked work goes under Next step, not Done.
   - **Decisions** — what you chose, why, and what you rejected. This is the part a summary loses first.
   - **Next step** — the exact command or `file:line`. One action someone can start without asking.
   - **Open questions** — what only the user can decide.
   - **Commands that worked** — so the next session doesn't rediscover them.
3. Keep it under ~1,500 tokens. Link to files; don't paste them.
4. Tell the user: "HANDOFF.md written — run /clear (or start the next agent) and say 'continue from HANDOFF.md'."
5. Add `HANDOFF.md` to `.gitignore` unless the team wants it committed.

## Steps (incoming session)
1. Read `HANDOFF.md`. Re-run the "still failing" command if there is one.
2. Start at Next step. Open other files only when that step needs them.
3. When the step is done, update the handoff (or delete it when the task is finished).

## Judge
- The script reports git state only. It does not know the goal, the reasons or what was verified — you do. A handoff that is just the facts block is not done.
- Write what is true now. If a test was green an hour ago but code changed since, it goes under Next step ("re-run X"), not Done.
- No secrets, tokens or customer data in the file.

## Don't
- Don't paste transcripts, logs or diffs into the handoff.
- Don't write "continue the work" as the next step.
- Don't rely on auto-compaction alone: it runs when the context is already at its limit, it is written from the model's memory of that whole context, and it does not survive a switch to another tool.

## Measured
- Our 50 longest real Claude Code sessions (files dated 2026-12-14 to 12-20 UTC; numbers from the API usage fields): the first call carried a median 38,354 tokens of context, the last call 212,290. Auto-compaction fired 10 times, each at ~364k–367k tokens of context, and the next call still carried a median 47,681.
- 5 of those sessions, handoffs written from their facts with this template: 677–1,165 tokens (count_tokens). Starting a fresh session from the handoff = first-call base + handoff = 39,130–49,298 tokens, against 154,574–316,816 at the end of the same sessions.
- Re-reading the same file was not where our tokens went: of 153 text-file reads, 1 was a repeat without a change in between (38 of 394 image reads were). Tool output was: see the quiet-runs skill.
- Details: `bench/session-handoff/RESULTS.md`.
