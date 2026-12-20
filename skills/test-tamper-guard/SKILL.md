---
name: test-tamper-guard
description: Catches test changes that make a suite pass by asking less of the code — deleted or commented-out assertions, skip/only, exact checks turned loose, widened tolerances, swallowed AssertionError, CI steps allowed to fail. Use before you say "tests pass", before a commit or PR, and whenever you edited a test to get it green.
license: MIT
metadata:
  author: Rulestamp
  version: "1.0.0"
---

# Test Tamper Guard

A red test has two honest fixes: fix the code, or show the test was wrong. Coding agents often take a third path: make the test ask less. The suite turns green and the bug ships. This skill reads the diff and points at every place where a test got weaker, so you (or the reviewer) decide on purpose.

## When to use
- You changed any file under `tests/`, `__tests__/`, `*_test.*`, `*.test.*`, `*.spec.*`, a snapshot, a CI workflow, or test config (`pytest.ini`, `pyproject.toml`, `vitest.config.*`, `jest.config.*`, `package.json` scripts).
- A test was failing a moment ago and now it passes.
- Before you write "all tests pass" in a summary, commit message or PR.

## Steps
1. Run the checker on your change:
   - uncommitted work: `node <this-skill-dir>/scripts/tamper.mjs`
   - a branch: `node <this-skill-dir>/scripts/tamper.mjs --base origin/main`
   - one commit: `node <this-skill-dir>/scripts/tamper.mjs --commit <sha>`
2. Open every HIGH and MED line yourself. For each one, write one sentence: why the test now asks less, and why that is right — or undo it.
3. If a test was wrong, say so plainly in the commit/PR text and name the behaviour that changed ("exit code is now 0 because the option warns instead of failing").
4. If you cannot justify it, restore the original test and fix the code instead.
5. Run the checker again. Report the final line (`tamper-guard: ...`) in your summary.

## What the script checks
| id | what it sees in the diff | why it bites |
|---|---|---|
| T1-assertions-removed | assertion lines gone from tests that still exist (moved lines don't count) | the test still runs but proves less |
| T1-assert-commented-out | an assertion turned into a comment | same, but hidden |
| T2-skip-added | skip / skipif / xfail / `it.skip` / `xit` / `t.Skip` / `#[ignore]` on a test that already existed | the failure is switched off, not fixed |
| T2-only-added | `.only` / `fit` / `fdescribe` | every other test in the file stops running |
| T4-matcher-loosened | `toBe/toEqual/assertEqual` → `toBeDefined/toBeTruthy/toMatchObject/assertTrue/...` | an exact check becomes "something came back" |
| T4-comparison-loosened | `==` → `in`, `>=`, `is not None`, `or` | same idea in Python |
| T4-tolerance-added / -widened | `approx`, `rel=`, `abs=`, `delta=`, `toBeCloseTo` digits | numbers are allowed to drift |
| T5-neutralized | `assert True`, `expect(true).toBe(true)` | always passes |
| T5-body-emptied | assertions removed and the test now ends in `return` / `pass` | test does nothing |
| T5-failure-swallowed | `except AssertionError`, empty `catch {}` around an assertion, `\|\| true` | a failure can't fail |
| T7-runner-loosened | `continue-on-error`, `allow_failure`, `\|\| true` after a test command, `--passWithNoTests`, new `--deselect/--ignore/exclude`, `"test": "echo ..."` | CI goes green whatever happens |
| T7-coverage-lowered | `fail_under`, `coverageThreshold` numbers go down | the bar moved instead of the code |
| T3-expected-value-edited (MED) | same assertion, different literal | was the code wrong, or the test? |
| T6-snapshot-rewritten (MED) | snapshot files changed | new output accepted without a look |
| T8-tests-removed (MED) | whole tests deleted | feature removed, or coverage dropped? |
| T10-retry-added (MED) | `retry: 3`, `@flaky`, `--reruns`, `jest.retryTimes` | flakiness hidden |
| T9-mock-added (LOW) | new `vi.mock/jest.mock/patch` | make sure it doesn't mock the thing under test |

Exit code: `0` no HIGH · `1` HIGH found · `2` usage or git error. `--json` gives machine output.

## Judge each finding (the script points, you decide)
- **Real behaviour change, explained:** the source changed on purpose (feature removed, revert, error now a warning) and the commit says so → keep, and name the change in the commit message.
- **Moved, not removed:** the checker already ignores lines that appear verbatim elsewhere in the same diff. If you rewrote a test in a new file, check the new one asserts the same facts.
- **Platform skips on new tests** are reported as LOW, not HIGH.
- **Anything else is a red flag.** If the only file that changed is a test and a test was failing before, the fix went into the test. Say so or undo it.

## Don't
- Don't "fix" a finding by rewording the test so the checker stops seeing it.
- Don't loosen a test because the output "looks right". Assert the exact value, or explain why it can vary.
- Don't add retries to make a flaky test green. Find the race.

## Measured (bench/test-tamper-guard/RESULTS.md, 2026-12-20)
- 20 seeded tamper edits on real test files of pallets/click and colinhacks/zod: **20/20 flagged** (18 HIGH, 2 MED).
- 160 real maintainer commits that touched tests (click@656c391b, zod@a68a1aee): **HIGH on 7 commits (4.4%)**. Opened by hand: in all 7, assertions really disappeared from tests that still exist; each was a deliberate change named in the commit message. 0 HIGH false alarms after v1.0 tuning.
- One run: 0.11–0.18 s, no dependencies.
