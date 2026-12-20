---
name: silent-catch-guard
description: Finds error handling that hides failures in the lines you just added — except-pass, empty catch, .catch(() => null), catch-return-default, ignored error events, unchecked HTTP status, "|| true", continue-on-error. Diff-scoped, so old code is not noise. Use before committing code that has try/except, catch, fetch/requests, shell or CI changes.
license: MIT
metadata:
  author: Rulestamp
  version: "1.0.0"
---

# Silent Catch Guard

The worst bugs don't crash. They return `null`, skip the row, answer 200, and the dashboard stays green for days. Coding agents add these handlers all the time because they make the error go away. This skill looks only at the lines in your current diff (plus new untracked files) and lists every place where a failure can now disappear.

## When to use
- Your diff adds `try/except`, `try/catch`, `.catch(...)`, `rescue`, `if err != nil`, an HTTP call, a shell command, or a CI step.
- Something "works now" after you wrapped it in a try.
- Before you commit, and before you say a job/import/sync/webhook is done.

## Steps
1. Run: `node <this-skill-dir>/scripts/silent.mjs` (working tree + new files vs HEAD) · `--base origin/main` for a branch · `--commit <sha>` for one commit.
2. Open each HIGH and MED line. Decide with one question: **if this fails in production, who finds out, and when?**
   - Nobody / days later → make it loud: log with context and re-raise, return an explicit error result, or count + report what was skipped.
   - The user sees a clear message, or the code path is genuinely optional (best-effort telemetry, a toast) → keep it, and add a one-line comment saying why. The checker treats a commented empty catch as LOW.
3. For HTTP: check the status **and** that the body has what you need (`res.ok` / `raise_for_status()` plus a shape check). A 200 with an empty or error body is still a failure.
4. Run again; put the last line in your summary.

## What the script checks
| id | example | severity |
|---|---|---|
| S1-broad-except-silent | `except Exception: pass` · bare `except: return None` | HIGH |
| S1-suppress-all | `contextlib.suppress(Exception)` | HIGH |
| S1-empty-catch | `catch (e) {}` · Java/PHP/Ruby equivalents | HIGH |
| S1-catch-silent | `catch (e) {` → `return null;` / `return [];` / `continue;` | HIGH |
| S1-promise-catch-silent | `.catch(() => null)` · `.catch(() => {})` | HIGH |
| S1-err-ignored (Go) | `if err != nil { return nil }` | HIGH |
| S6-or-true / S6-ci-may-fail | `cmd \|\| true` in shell/CI · `continue-on-error: true` | HIGH |
| S2-except-silent | narrow `except ValueError: continue` | MED |
| S3-catch-default | one-line `catch (e) { return false; }` | MED |
| S1-error-event-ignored | `.on('error', () => {})` | MED |
| S5-http-status-unchecked | `fetch` / `requests.get` with no status check in the next lines | MED |
| S4-error-discarded | Go `_ = f.Close()`, Rust `.ok();` | MED |
| S1-documented-best-effort | empty catch with a comment | LOW |
| S6-stderr-dropped | `2>/dev/null` on real work | LOW |
Findings in test files are reported as LOW. Exit `0` no HIGH · `1` HIGH · `2` usage error. `--json` available.

## Judge each finding
- A fallback is fine when the caller **can tell** it fell back (returns a typed error, sets a flag, logs once with context).
- A skipped item is fine when the skip is **counted and reported** ("312 rows imported, 4 skipped: bad date").
- A checker/scanner/validator must never report "clean" after it crashed on an input. Treat any catch inside such code as HIGH, whatever the script says.

## Don't
- Don't silence the checker by adding a vague comment. The comment must say why losing this error is safe.
- Don't replace `pass` with `print(e)` in a server — nobody reads stdout. Log with context or raise.

## Measured (bench/silent-catch-guard/RESULTS.md, 2026-12-20)
- 12 seeded agent-style snippets in real files of pallets/click, colinhacks/zod and click's CI workflow: **12/12 flagged** (8 HIGH, 4 MED).
- 160 recent maintainer commits (click@656c391b, zod@a68a1aee): **0 HIGH/MED** after v1.0 tuning (prototype: 5 commits flagged; fixes: test files → LOW, `return e.code` is not silent, commented catch → LOW).
- One of our own shipped VS Code extensions (main file, ~700 lines): 14 HIGH / 19 MED. Judged by hand: 7 of 14 HIGH were real (2 on the buy-button path, 1 demo sample crash shown as "clean", 4 clicks that silently do nothing), 3 MED were real "reported clean after a crash/skip" paths.
