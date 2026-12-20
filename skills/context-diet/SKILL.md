---
name: context-diet
description: Measure the instruction files your coding agent re-sends on every turn (CLAUDE.md and its @imports, .claude/rules, AGENTS.md, GEMINI.md, Cursor always-apply rules) and cut the repeats, dated logs and long reference blocks without losing a rule. Also shows what Codex silently drops past its 32 KiB AGENTS.md budget. Use when CLAUDE.md/AGENTS.md feels long, sessions fill up fast, or before adding more rules.
license: MIT
metadata:
  author: Rulestamp
  version: "1.0.0"
---
# Context Diet

Your instruction files ride along with every single turn. A rule written twice is paid for twice, every turn, for the whole session. A dated changelog inside CLAUDE.md is not a rule at all.

## When to use
- CLAUDE.md, AGENTS.md or GEMINI.md is past ~200 lines, or several of them exist.
- Before adding a new rule ("is it already there in another file?").
- A repo is used with Codex: AGENTS.md files together over 32 KiB are cut, and the cut part never reaches the model.
- The user says sessions "fill up" or "forget rules".

## Steps
1. Run from the folder where the agent is started:
   `node <this-skill-dir>/scripts/context-diet.mjs . --repo-only`
   (drop `--repo-only` to include instruction files in parent folders; add `--home` to include ~/.claude/CLAUDE.md, ~/.claude/rules, auto-memory MEMORY.md, ~/.codex/AGENTS.md, ~/.gemini/GEMINI.md)
2. Read the per-agent bill. The first number is what is sent with every turn.
3. Read every cut candidate yourself and decide. The script only points:
   - `dup` — the same paragraph appears in 2+ loaded files. Keep it in ONE file (the one loaded first or the one the owner edits), delete the other copies.
   - `history` — a section where most lines carry dates. That is a log. Move it to `docs/history.md` (or similar) and leave one line: "History: docs/history.md".
   - `code-block` — a long example. Move it to a file and point to it.
   - `long-section` — keep the rule sentence, move the explanation to a file read on demand (`.claude/rules/<topic>.md` with `paths:` frontmatter loads only when matching files are touched).
   - `dated-quotes` / `KEEP` — someone's exact words (an owner, a client, a regulator). Never paraphrase, never delete without asking. You may move them to one home and remove exact repeats.
   - `CUT` (Codex) — the sections listed past 32 KiB are never seen by Codex. Shorten, split into nested AGENTS.md files, or raise `project_doc_max_bytes` in ~/.codex/config.toml.
4. Make the edits, then re-run the script and report before → after tokens per turn.
5. Check that every quoted sentence that existed before still exists after (grep a few).

## What the script counts
| agent | loaded at start, every turn | on demand (listed, not counted) |
|---|---|---|
| Claude Code | CLAUDE.md, .claude/CLAUDE.md, CLAUDE.local.md from the start folder and every parent (not `/`), their `@imports` (4 hops, not inside code), `.claude/rules/*.md` without `paths:`; AGENTS.md only when no CLAUDE.md exists; with `--home`: user files + MEMORY.md | subfolder CLAUDE.md, rules with `paths:` |
| Codex CLI | AGENTS.override.md or AGENTS.md per folder, git root → start folder; budget 32,768 bytes (`project_doc_max_bytes`) | — |
| Cursor | `.cursor/rules/*.mdc` with `alwaysApply: true`, `.cursorrules`, root AGENTS.md | rules attached by glob/description |
| Gemini CLI | GEMINI.md git root → start folder (+ `~/.gemini/GEMINI.md` with `--home`), `@imports` | — |

Token numbers are estimates calibrated against Anthropic's count_tokens endpoint (2026-12-20): English ~2.7 chars/token, code ~2.4, Korean/CJK ~1.6 tokens per character. The old "chars ÷ 4" rule undercounts these files by about 1.5×.

## Judge each finding
- A repeat that is a deliberate "read this first" banner in two different tools' files (CLAUDE.md for Claude, AGENTS.md for Codex) is not waste if each tool reads only its own file. Check the per-agent list before deleting.
- Dates inside rules ("since 2026-03, use pnpm") are fine. Only a section that is mostly dated entries is a log.
- Prompt caching makes repeated context cheaper after the first turn (cache reads), but it still fills the context window every turn and makes the rules harder for the model to follow. Fewer, sharper lines win either way.

## Don't
- Don't delete or reword quoted instructions from a person. Move, don't paraphrase.
- Don't replace rules with "see docs" links the agent will never open. Keep the one-line rule, move only the detail.
- Don't create `.claudeignore` — Claude Code ignores it. Use `permissions.deny` (see the heavy-file-fence skill).

## Measured
- 13 popular repos with the largest root instruction files (pinned SHAs, 2026-12-20): Claude Code loads a median 7,706 tokens of instructions per turn (range 5,746–20,223, count_tokens). In 2 of 13, AGENTS.md is over Codex's 32 KiB budget: one loses 25,292 bytes (11 sections, including its testing rules), one loses 504 bytes.
- Our own agent instruction files (CLAUDE.md + handbook + task brief, copies): 16,838 → 14,201 tokens per turn (−15.7%) after removing exact repeats and moving one reference section; 0 of 34 quoted sentences lost.
- Details: `bench/context-diet/RESULTS.md`.
