# 21 of 21 real bugs lived under a green test file

We replayed 22 real bug fixes from [pallets/click](https://github.com/pallets/click). Before each fix, the test file that covered the broken code was **fully green while the bug was live — 21 times out of 21**. Only the new, specific test turned red.

Coding agents write "fixed, and added a test" all day. A green suite does not tell you whether that test would ever catch the bug again, whether an assertion quietly disappeared on the way to green, or whether the package it just added exists.

These are 12 Agent Skills for **Claude Code, Codex, Cursor, Gemini CLI** and other agents that read `SKILL.md`. Each skill is three things:

1. **instructions** the agent follows (when to run, how to judge each finding),
2. **a zero-dependency checker** (`node script.mjs` — no `npm install`),
3. **a receipt**: what it caught on real public repos or real work, with commit SHAs, in [`bench/`](bench/).

The script points. The agent opens every line and decides.

```bash
npx skills add jmshinhwa/rulestamp-skills
```

## What each one caught when we ran it (2026-12-20)

| skill | the failure it stops | measured |
|---|---|---|
| [regression-lock](skills/regression-lock/SKILL.md) | "fixed + added a test", where the test passes even without the fix | 22/22 real click fixes proven LOCKED; a typical happy-path test on the same fix → NOT LOCKED |
| [test-tamper-guard](skills/test-tamper-guard/SKILL.md) | tests made green by asking less: deleted asserts, `skip`/`only`, `toBe` → `toBeDefined`, widened tolerance, `\|\| true` in CI | 20/20 seeded tamper edits flagged · HIGH on 7 of 160 real maintainer commits, all 7 factually right |
| [silent-catch-guard](skills/silent-catch-guard/SKILL.md) | `except: pass`, empty `catch {}`, `.catch(() => null)`, unchecked HTTP status, in the lines you just added | 12/12 seeded · 0 alarms on 160 maintainer commits · 7 real silent failures in one of our own shipped extensions |
| [phantom-dependency-guard](skills/phantom-dependency-guard/SKILL.md) | made-up or look-alike package names, pulled malware, brand-new packages, install scripts | 99/99 of the newest npm malware advisories flagged · 0 HIGH on 515 real dependencies of 6 popular projects |
| [live-reread](skills/live-reread/SKILL.md) | "deployed" while visitors get a 403, a soft-404, an old cache or `noindex` | a live site answered Python's default User-Agent with **403** while browsers got 200 |
| [context-diet](skills/context-diet/SKILL.md) | instruction files re-sent every turn; Codex silently cutting AGENTS.md past 32 KiB | 13 popular repos: median 7,706 tokens/turn · one repo's AGENTS.md loses 25,292 bytes in Codex, testing rules included |
| [heavy-file-fence](skills/heavy-file-fence/SKILL.md) | lockfiles, bundles and snapshots that flood a read or grep | 5 popular repos: 14–50% of all text tokens sit in fenceable files; biggest single file 276k–897k tokens |
| [quiet-runs](skills/quiet-runs/SKILL.md) | 20k-token test logs for a one-line answer | express test suite: 23,822 → 102 tokens · failure details kept in 16/16 broken runs |
| [session-handoff](skills/session-handoff/SKILL.md) | losing the thread at `/clear`, or carrying 200k tokens into the next task | handoffs of 677–1,165 tokens vs 154k–317k tokens at the end of the same real sessions |
| [stripe-webhook-guard](skills/stripe-webhook-guard/SKILL.md) | unsigned or fail-open webhooks, double fulfilment on retries, 4xx on unhandled events, committed `whsec_` | holdout of 22 public repos: 21/21 findings real, in 6 repos |
| [n8n-soft200-guard](skills/n8n-soft200-guard/SKILL.md) | runs marked "Succeeded" that wrote nothing | 361 public workflows: 8/8 dead-end error outputs real · 12 of 20 sampled unchecked writes real |
| [supabase-rls-guard](skills/supabase-rls-guard/SKILL.md) | tables without RLS, `using (true)` writes, service-role key in the browser | 16 random public projects: 11 of 16 HIGH real, in 4 projects |

Precision is printed as measured, misses included. Every number above comes from `bench/<skill>/RESULTS.md`, which lists the repos, the commit SHAs, the commands and each hand judgment. Security findings in other people's repos are reported in aggregate; we name no project as vulnerable.

## Install

```bash
# all 12, choose agents interactively
npx skills add jmshinhwa/rulestamp-skills

# one skill, one agent
npx skills add jmshinhwa/rulestamp-skills --skill regression-lock -a claude-code
npx skills add jmshinhwa/rulestamp-skills --skill test-tamper-guard -a codex

# see what is inside first
npx skills add jmshinhwa/rulestamp-skills --list
```

Claude Code plugin route: `/plugin marketplace add jmshinhwa/rulestamp-skills` then `/plugin install rulestamp-skills@rulestamp`.

Needs Node ≥ 18 and git. The checkers are single files with no dependencies. Only two touch the network: `phantom-dependency-guard` (public npm/PyPI registry, package names only) and `live-reread` (the URLs you give it).

## What a run looks like

A seeded edit of the kind agents make to get a red test green — one line in a [zod](https://github.com/colinhacks/zod) test:

```text
$ node .claude/skills/test-tamper-guard/scripts/tamper.mjs
HIGH T4-matcher-loosened  packages/zod/src/v4/classic/tests/string.test.ts:24  exact check replaced by a weaker one:
      - expect(schema.minLength).toBe(1);
      + expect(schema.minLength).toBeDefined();
tamper-guard: 1 test file(s), 0 source file(s) changed · assertions -1 +1 · 1 HIGH 0 MED 0 LOW · only tests changed, no source: if a test was failing, the fix went into the test
```

The real fix from click commit `0551bf5`, but with a "regression test" that only checks something came back:

```text
$ node .claude/skills/regression-lock/scripts/lock.mjs --test "python -m pytest -q tests/test_formatting.py"
NOT LOCKED: the test also passes WITHOUT the fix — it would not catch this bug coming back
  without fix: exit 0 in 1.0s · with fix: exit 0 in 0.9s
  tests: tests/test_formatting.py
  fix:   src/click/formatting.py
```

The agent then has to say, line by line, why the change is right or undo it. That step is the point.

## What the numbers do not say

- Recall on the Stripe and Supabase holdouts was not measured — only precision (how many findings were real).
- `n8n-soft200-guard`'s broadest rule (unchecked HTTP/AI → write) was right 12 times in a sample of 20. Treat it as a reading list, not a verdict.
- `phantom-dependency-guard`: name look-alike alone caught only 2 of 99 npm malware packages. Package age (< 30 days) and registry state did most of the work.
- `session-handoff` starts the next session at about the same size as Claude Code's auto-compaction. Its value is choosing the moment, keeping git facts, and surviving `/clear` or a switch to another agent.
- The seeded tests (tamper, silent-catch) were written by us; the real-commit tests show the noise level, not how often real agents cheat.

## Layout

```
skills/<name>/SKILL.md            instructions + "Measured" section
skills/<name>/scripts/*.mjs       the checker (Node, no dependencies)
bench/<name>/RESULTS.md           how each number was made, with SHAs
bench/<name>/*.mjs|*.py           seeded/self tests you can re-run
```

## License

MIT. Bench clones of third-party repos are not included; `RESULTS.md` cites them by URL and commit.

---
Rulestamp · [github.com/jmshinhwa](https://github.com/jmshinhwa)
