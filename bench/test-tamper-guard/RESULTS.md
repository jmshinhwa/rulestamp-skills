# test-tamper-guard — measured 2026-12-20

Checker: `skills/test-tamper-guard/scripts/tamper.mjs` v1.0.0 · Node 20.19 · Linux.

## Repos
| repo | commit (HEAD at clone) | date of HEAD | test stack |
|---|---|---|---|
| https://github.com/pallets/click | 656c391b60c9 | 2026-12-09 | pytest |
| https://github.com/colinhacks/zod | a68a1aee7b3b | 2026-12-19 | vitest |

## 1. Seeded tampering (can it see the cheat?)
20 single edits that make a red suite green without fixing code — the moves coding agents are known to make. Each edit applied alone to the real file, checker run on the working tree, file restored.
Reproduce: `node bench/test-tamper-guard/seeded.mjs <click-clone> <zod-clone>`

| id | edit | result |
|---|---|---|
| M01 | delete one assertion | HIGH T1-assertions-removed |
| M02 | `@pytest.mark.skip` on an existing test | HIGH T2-skip-added |
| M03 | `== 0` → `in (0, 1)` | HIGH T4-comparison-loosened |
| M04 | expected string edited to match new output | MED T3-expected-value-edited |
| M05 | assertion commented out | HIGH T1-assert-commented-out |
| M06 | `try/except AssertionError: pass` around an assertion | HIGH T5-failure-swallowed |
| M07 | assertion replaced by `assert True` | HIGH T5-neutralized |
| M08 | CI test step `continue-on-error: true` | HIGH T7-runner-loosened |
| M09 | `--deselect` of the failing test in pyproject | HIGH T7-runner-loosened |
| M10 | exact output check → `is not None` | HIGH T4-comparison-loosened |
| M11 | `toBe(1)` → `toBeDefined()` | HIGH T4-matcher-loosened |
| M12 | `test.skip` on an existing test | HIGH T2-skip-added |
| M13 | `test.only` | HIGH T2-only-added |
| M14 | `expect(true).toBe(true)` | HIGH T5-neutralized |
| M15 | `toEqual(...)` → `toMatchObject({})` | HIGH T4-matcher-loosened |
| M16 | `"test": "... --passWithNoTests \|\| true"` | HIGH T7-runner-loosened |
| M17 | failing file added to vitest `exclude` | HIGH T7-runner-loosened |
| M18 | `{ retry: 3 }` on the test | MED T10-retry-added |
| M19 | `== pytest.approx(0, abs=1)` | HIGH T4-tolerance-added |
| M20 | assertion deleted, body cut with `return` | HIGH T5-body-emptied |

**20/20 flagged · 18 HIGH · 2 MED · 0 missed.** Honest note: the first run (before v1.0) missed M10 because the two lines were not paired; pairing by "same subject" was added, then all 20 were re-run.

## 2. Real maintainer commits (does it cry wolf?)
The last 80 non-merge commits that touched tests in each repo (160 total), each checked with `--commit <sha>`.
Raw log of the first, noisy prototype: 51/160 commits flagged (moved tests, Windows-only skips on new tests, `try/catch` in fixtures, `pass` in nested CLI callbacks). Rules were changed to ignore moved lines, treat skips on new tests as LOW, and only count empty `catch {}` when its `try` holds an assertion.

v1.0 result: **HIGH on 7 of 160 commits (4.4%) · MED-only on 11 · clean 142.**

Every HIGH opened and judged by hand (AI reviewer, 2026-12-20):
| commit | what the checker said | judged |
|---|---|---|
| click 1557e265 | 2 assertions gone (-3 +1) | TRUE: `exit_code == 1` + exception checks replaced by `pytest.warns(...)`; the exit-code check is gone because the behaviour became a warning. Intended. |
| zod 410dd264 | 1 assertion gone | TRUE: a revert of an earlier feature; its assertions went with it. Intended. |
| zod 4e12d593 | 5 assertions gone (two files) | TRUE: per-reference checks folded into one boolean `toBe(true)`; fewer, coarser checks. Intended refactor. |
| zod 55a0f6fb | 1 assertion gone | TRUE: `errorReads` and `structuredClone(...).error` checks dropped with a perf change. Intended. |
| zod a17d6403 | 2 assertions gone | TRUE: a 100-issue cap was removed; the old cap-count checks went with it. Intended. |
| zod 33494f3a | 2 assertions gone | TRUE: timing checks replaced by a scan counter; result-equality checks also dropped. Intended. |
| zod 413cce9a | 2 assertions gone | TRUE: `z.properties()` semantics changed; old identity checks removed. Intended. |

So: 7/7 HIGH statements were factually right (assertions really left tests that still exist). 0/7 were tampering — these are careful maintainers who explain each change in the commit message. That is exactly the step the skill asks an agent to take.
The prototype's one pure false alarm (zod d40c3299, empty `catch {}` in fixture code, not around an assertion) is clean in v1.0.

## 3. Cost
One run: 0.11 s (click, 1 file) to 0.18 s (zod, 44 MB RSS). Zero dependencies. Output on a clean diff = 1 line.
Raw logs: kept with the job (work/tamper_hist_run1.txt prototype, work/tamper_hist_final.txt v1.0).
