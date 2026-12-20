# silent-catch-guard — measured 2026-12-20

Script: `skills/silent-catch-guard/scripts/silent.mjs` v1.0.0 · Node 20.19.

## 1. Seeded (does it see the swallow?)
12 snippets a coding agent typically adds, appended one at a time to real files: `src/click/utils.py` (pallets/click@656c391b60c9), `packages/zod/src/v4/core/util.ts` (colinhacks/zod@a68a1aee7b3b), click `.github/workflows/tests.yaml`. Reproduce: `node bench/silent-catch-guard/seeded.mjs <click> <zod>`.

| id | snippet | result |
|---|---|---|
| S01 | `except Exception: pass` | HIGH S1-broad-except-silent |
| S02 | bare `except: return None` | HIGH S1-broad-except-silent |
| S03 | `contextlib.suppress(Exception)` | HIGH S1-suppress-all |
| S04 | `requests.get(...)` then `.json()` | MED S5-http-status-unchecked |
| S05 | `except ValueError: continue` | MED S2-except-silent |
| S06 | `try { await persist(d) } catch (e) {}` | HIGH S1-empty-catch |
| S07 | `.catch(() => null)` | HIGH S1-promise-catch-silent |
| S08 | `catch (err) { return []; }` | HIGH S1-catch-silent |
| S09 | `await fetch(url)` then `.json()` | MED S5-http-status-unchecked |
| S10 | `req.on("error", () => {})` | MED S1-error-event-ignored |
| S11 | CI `pytest -q \|\| true` | HIGH S6-or-true |
| S12 | CI job `continue-on-error: true` | HIGH S6-ci-may-fail |
**12/12 flagged · 8 HIGH · 4 MED · 0 missed.** Repos clean after the run.

## 2. Real maintainer commits (noise)
Last 80 non-merge commits of click and of zod (160), `--commit <sha>` each.
- Prototype: 5 commits with HIGH/MED — 4 in click test files (narrow `except OSError: return False` helpers, `except SystemExit as e: return e.code`), 1 in zod (`} catch { // reason... }`, a documented best-effort).
- v1.0 (test-file findings → LOW; `return <name>` is not silent; a comment in the catch → LOW documented): **0 of 160 commits with HIGH/MED.**

## 3. Our own code (the reason this skill exists)
Our own incident log has a long run of "silently" entries — a background job that died silently right after its start check, a data read silently skipped for 2 days, rows silently lost in a write race, a review step that silently cut 12 of 52 rows. 
We ran the guard on the full source of one of our own shipped VS Code extensions (its main `auto.js`, ~700 lines):
**14 HIGH · 19 MED · 2 LOW.** Each HIGH judged by hand:
- real (7): demo-sample engine crash swallowed → the sample shows no findings; two `openExternal` calls on the review/buy click path swallowed → the click silently does nothing; two clipboard copies and two "open document" calls swallowed → button does nothing, no message.
- harmless best-effort (7): folder walk `stat`, toast messages, config read, in-memory counter, trust-badge JSON parse/request.
MED judged: 3 real — files over 512 KB and engine crashes are `continue`d, and a crash on the open document returns `null`, so the extension can show "no problems" for a file it never checked. 8 MED (fallback getters) not judged one by one.

## Cost
One run on a 1-file diff: ~0.1 s. Zero dependencies.
