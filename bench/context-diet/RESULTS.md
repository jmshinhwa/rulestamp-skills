# context-diet — measured results

Date: 2026-12-20 (UTC). Script: `skills/context-diet/scripts/context-diet.mjs`.
Token counts marked "count_tokens" come from Anthropic's `/v1/messages/count_tokens` endpoint (model `claude-opus-5-5`); "est." = the script's own estimate.

## Calibration of the estimate (why not chars ÷ 4)
7 files counted with count_tokens vs. the script's per-character-class estimate:

| file type | chars | count_tokens | chars per token | script est. error |
|---|---|---|---|---|
| English docs (Markdown) | 59,960 | 22,199 | 2.70 | −0% |
| English README | 14,874 | 5,456 | 2.73 | +1% |
| Korean + English rules (4 files) | 6,223–14,226 | 2,493–6,924 | — | −9% … +8% |
| package-lock.json (first 60k chars) | 60,000 | 33,339 | 1.80 | (data class 1.7) |
| minified JS | 59,724 | 32,436 | 1.84 | — |
| pnpm-lock.yaml | 40,000 | 27,520 | 1.45 | — |
| TypeScript source | 21,601 | 8,727 | 2.48 | — |

chars ÷ 4 undercounts English Markdown by ~1.5× and lockfiles by ~2.2× on the current tokenizer.

## (a) 13 popular public repos — what Claude Code / Codex load every turn
How chosen: 58 popular repos checked through the GitHub tree API on 2026-12-20; the 13 with the largest root instruction files were sparse-cloned at the SHA below (instruction files + everything they `@import`). Run with `--repo-only` (parent folders ignored).

| repo | SHA | Claude Code (count_tokens) | est. | Codex bytes | Codex cut (bytes) | on-demand files (tokens) |
|---|---|---|---|---|---|---|
| modelcontextprotocol/servers | 27190e142ff4 | 20,223 | 21,493 | 58,060 | **25,292** (11 sections) | 0 |
| vercel/next.js | b1679ee0ad73 | 12,308 | 12,319 | 33,272 | **504** | 2 (8) |
| appwrite/appwrite | 3bb7aa3b8be2 | 11,934 | 10,755 | 29,058 | 0 | 2 (116) |
| anthropics/anthropic-sdk-python | bf66a99f6773 | 11,476 | 11,780 | — (no AGENTS.md) | — | 0 |
| PostHog/posthog | 91bf421c3992 | 9,860 | 10,833 | 29,276 | 0 | 95 (452,024) |
| apache/airflow | e2ee95ab5d0d | 9,611 | 9,513 | 25,699 | 0 | 0 |
| pydantic/pydantic-ai | d3770f8d9924 | 7,706 | 7,767 | 20,973 | 0 | 25 (147,628) |
| oven-sh/bun | bf1961009cf0 | 7,539 | 6,860 | 18,527 | 0 | 10 (93,912) |
| langchain-ai/langchain | e05f625e5719 | 7,536 | 7,797 | 21,087 | 0 | 0 |
| astral-sh/ruff | 01397a117be1 | 7,428 | 7,925 | 21,388 | 0 | 0 |
| vercel/ai | 94bffe07b2a3 | 6,280 | 6,666 | 18,009 | 0 | 1 (4) |
| openai/openai-agents-python | 3db9e9a1346e | 5,936 | 6,709 | 18,115 | 0 | 0 |
| electron/electron | c2fa0af34a85 | 5,746 | 5,729 | — (no AGENTS.md) | — | 2 (2,473) |

- Median Claude Code load: **7,706 tokens per turn** (range 5,746–20,223). Script estimate vs count_tokens: mean +2.2%, worst −10% / +13%.
- **2 of 13 exceed Codex's 32 KiB project-instruction budget** (`project_doc_max_bytes`, default 32,768 — read from `codex-rs/config/src/config_toml.rs`). In the larger case the sections past the cut include "Maintenance rules", "Issue-driven work style", "Responding to code reviews" and "Always test new or modified code".
- What the script found to move in these repos was small (0–1,423 tokens: repeats, dated sections, long code blocks). Well-kept public files are mostly rules; the main finding for them is the Codex cut and the size itself. The script also flagged 1–5 "long sections" in 7 repos (not counted as movable — needs a human call).

## (b) Our own agent instructions — before / after (copies, originals untouched)
What one of our own coding-agent sessions starts with: a root `CLAUDE.md` (auto-loaded) + a team handbook file (read first, by rule) + the task brief (pasted into the prompt). Modelled as a CLAUDE.md copy that `@imports` the other two, in an empty folder.

| file | before (count_tokens) | after (count_tokens) | what changed |
|---|---|---|---|
| CLAUDE.md | 3,214 | 3,214 | nothing (it is the single home of the verbatim rules) |
| handbook | 6,915 | 4,608 | 17 lines that repeated CLAUDE.md word for word removed + one pointer line; one reference section (machines/accounts) moved word for word to a file read on demand (498 tokens) |
| task brief | 6,709 | 6,379 | 7 repeated lines removed + one pointer line |
| **total per turn** | **16,838** | **14,201** | **−2,637 tokens (−15.7%)** |

- Quote check: 34 unique quoted spans (`"…"`, `“…”`, ≥15 chars) in the before set; **0 missing** in the after set (script-checked, then read by hand).
- Not cut, on purpose: verbatim quoted instructions (the script marked them `dated-quotes` / `KEEP`; one verbatim order was marked `history` and stays whole). That is why the saving is 16%, not more: most of this always-loaded text is words that must stay exact.
- Script view: before ~17.3k est. → after ~14.5k est.

## Reproduce
```
node skills/context-diet/scripts/context-diet.mjs <repo> --repo-only          # text
node skills/context-diet/scripts/context-diet.mjs <repo> --repo-only --json   # numbers above
```
