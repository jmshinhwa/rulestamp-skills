---
name: quiet-runs
description: Run tests, builds, linters, installs and long scripts so the agent's context gets only the result (exit code + summary) on success and only the failing lines (+ context and tail) on failure, with the full log saved to a file instead of thrown away. Includes quiet flags per tool and a zero-dependency wrapper `run.mjs -- <cmd>`. Use before running any command whose output may be long.
license: MIT
metadata:
  author: Rulestamp
  version: "1.0.0"
---
# Quiet Runs

A passing test suite needs one line in the context: "1286 passing". The default reporter of a mid-size JS project prints 1,971 lines (~24k tokens) to say the same thing. Every one of those lines stays in the context for the rest of the session.

## When to use
- Any test, build, lint, type-check, install, deploy or data script whose output is longer than a screen.
- Re-running a suite to see whether a fix worked.
- Not needed for short commands (`git status`, `ls`) — just run them.

## Steps
1. Prefer the tool's own quiet mode (table below). It is the cheapest and keeps the tool's own failure formatting.
2. Wrap it so success collapses to one line and the full log is kept:
   `node <this-skill-dir>/scripts/run.mjs -- <command>`
   - exit 0 → `✓ exit 0 · 14s · 84 lines, 83 hidden · log: /tmp/quiet-runs/…log` + the run's summary line
   - exit ≠ 0 → error/failure lines with 1 line before and 2 after, repeats collapsed, frames inside node_modules / the runtime / pytest internals dropped, plus the last lines, then `✗ exit 1 · kept 12 of 48 lines · full log: …`
3. If the short view is not enough, grep the saved log (`grep -n "Error" <log>`) or re-run with `--all`. Don't re-run the whole suite with the loud reporter.
4. When you report to the user, quote the summary line and the failing test name — not the dump.

## Quiet flags
| tool | quiet command |
|---|---|
| pytest | `pytest -q --no-header -rfE --tb=short` (add `-p no:randomly` if order noise matters) |
| unittest | `python -m unittest -q` |
| mocha | `mocha --reporter dot` |
| jest | `jest --silent --reporters=summary` (older: `--silent`) |
| vitest | default `vitest run` is already short; `--reporter=dot --silent` hides console.log from tests |
| npm/pnpm/yarn scripts | `npm run -s <script>` · `pnpm -s <script>` · `yarn -s <script>` |
| npm install | `npm ci --no-audit --no-fund --loglevel=error` |
| pip | `pip install -q` |
| cargo | `cargo test -q` · `cargo build -q` |
| go | `run.mjs -- go test ./...` (passing packages print one `ok` line each; the wrapper keeps the exit code) |
| tsc | `tsc --noEmit --pretty false` |
| eslint | `eslint -f unix .` |
| docker build | `docker build -q .`, or `run.mjs -- docker build --progress=plain .` when you need the failing step |
| curl | `curl -sS -o /tmp/body -w '%{http_code}\n' URL` then read only the part you need |

## Judge
- The wrapper decides nothing about pass/fail — the exit code does. If a tool exits 0 on failure (some linters, some deploy scripts), read the summary line it shows and say so.
- If a needed line was hidden, that is a miss: note the pattern (e.g. a custom reporter word) and grep the log. The log is complete.
- vitest-style reporters are already compact; the wrapper saves little there. Use it anyway for the saved log and the exit line.

## Don't
- Don't pipe to `| tail -5` and call it done: a failure printed in the middle is lost, and the exit code is the tail's, not the test's.
- Don't use `2>/dev/null` to make output short — that hides the error, not the noise.
- Don't paste full logs into reports.

## Measured
- 4 real repos (click, flask, express, ufo; pinned SHAs, 2026-12-20), the same suite in 4 output modes, passing and with one deliberately broken test; tokens counted with Anthropic count_tokens.
- Passing: express 23,822 → 102 tokens (`--reporter dot` + run.mjs); click 1,668 → 125; flask 676 → 108; ufo 139 → 114.
- One failing test: express 24,216 → 244; click 2,172 → 530; flask 1,053 → 360; ufo 896 → 710. In all 16 failing runs the test name, the expected-vs-actual value and the file name were still in the output (3/3 checks each).
- Our own 50 longest Claude Code sessions: Bash output was 70.3% of all tool-result text (8.3M chars, 3,571 calls; 156 results over 10,000 chars).
- Details: `bench/quiet-runs/RESULTS.md`.
