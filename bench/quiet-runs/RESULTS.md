# quiet-runs — measured results

Date: 2026-12-20 (UTC). Script: `skills/quiet-runs/scripts/run.mjs`.
Each repo's own test suite, run 4 ways, once passing and once with ONE deliberately broken test. Tokens = Anthropic `/v1/messages/count_tokens` (`claude-opus-5-5`) on the exact text the agent would receive (stdout + stderr, ANSI colour stripped).
"Survives" = the failing test's name, the expected-vs-actual value and the test file name are all present in the output.

Repos (depth-1 clones): pallets/click 656c391b60c9 · pallets/flask 49943b5a9441 · expressjs/express 43fca52d28a4 · unjs/ufo f06c800d0c59.

| repo (runner) | state | default | quiet flags | run.mjs -- default | run.mjs -- quiet | survives |
|---|---|---|---|---|---|---|
| express (mocha, spec reporter) | pass | 23,822 | 197 | 92 | 102 | — |
| express | 1 failing | 24,216 | 600 | 1,204 | **244** | 3/3 in all 4 modes |
| click (pytest, 2,682 tests) | pass | 1,668 | 550 | 125 | 125 | — |
| click | 1 failing | 2,172 | 944 | 608 | **530** | 3/3 in all 4 modes |
| flask (pytest, 491 tests) | pass | 676 | 118 | 110 | 108 | — |
| flask | 1 failing | 1,053 | 350 | 483 | **360** | 3/3 in all 4 modes |
| ufo (vitest, 489 tests) | pass | 139 | 157 | 104 | 114 | — |
| ufo | 1 failing | 896 | 836 | 782 | **710** | 3/3 in all 4 modes |

Commands: default = `pytest -p no:cacheprovider` / `npm test` (express) / `npx vitest run`; quiet flags = `pytest -q --no-header -rfE --tb=short` / `mocha --reporter dot` / `vitest run --reporter=dot --silent`.
Breaks: click `assert "Hello Wrld!" in result.output`; flask `assert rv.data == b"X"`; express `.expect(201, done)` in res.status.js; ufo `out: "a/bX"` in join.test.ts. Each was restored after the run.

Reading the table honestly:
- The big win is loud reporters: express's default spec reporter prints 1,971 lines on a pass. Default output there is 68k characters — more than Claude Code's ~30,000-character inline Bash limit, so the agent would get a cut-off view with the failure at the far end.
- On pytest, quiet flags alone do most of the work; run.mjs adds the one-line pass view and the saved log.
- vitest's default is already short; the wrapper saves ~25 tokens on a pass and ~190 on a failure. We say so in the skill.
- With the loud reporter and a failure, run.mjs alone kept 1,204 tokens (stack frames from the spec output); quiet flags + run.mjs is the combination to use.
- Every mode kept the failure information in all 16 failing runs. The full log was saved every time.

## Why this skill exists here (our own sessions)
Read-only scan of our 50 largest Claude Code transcripts (`bench/session-handoff/scan_transcripts.py`), 2026-12-20 ~20:20 UTC:
- Bash tool results = **70.3%** of all tool-result text (8,323,285 chars over 3,571 calls); 156 Bash results were over 10,000 chars; median Bash result 916 chars, p90 6,442, max 29,587 (the inline cap).
- Only 8% of that Bash text came from test/build/install/deploy commands; most was ad-hoc `curl`, `grep`, `cat` and script output. That is why the wrapper is generic, not test-only.
- Re-run at ~20:57 UTC (live sessions had grown in the meantime): 73.6%, 180 results over 10,000 chars.

## Reproduce
`Q=<folder> ANTHROPIC_API_KEY=… python3 bench/quiet-runs/quiet_bench.py` (clone the 4 repos at the SHAs above into <folder> as owner_repo, e.g. pallets_click; `pip install pytest -e click -e flask asgiref` into <folder>/venv, `npm install` in express and ufo). It runs the 4 commands above in both states and count tokens on the captured text. The breaks are one-line edits listed above.

## Change after this bench (2026-12-20 ~21:13 UTC)
A clean-install test found that `run.mjs -- sh -c '...'` lost its quotes (arguments were joined and re-parsed by the shell). Fix: several arguments after `--` are now shell-quoted one by one; a single string argument still runs as written (pipes, `&&`). Every command in this bench is plain words (letters, `/`, `-`, `.`, `=`), which the quoting leaves unchanged, so the numbers above stand. Re-tested: quoted `sh -c` script, `FOO=bar cmd` prefix, a piped single string, a missing command (exit 127), nested quotes (exit code kept).
