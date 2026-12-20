---
name: regression-lock
description: Proves a bug-fix test really locks the bug — it must FAIL with the fix removed and PASS with it. Use after you fix any bug, before you say "fixed" or "added a regression test", and when reviewing a fix PR. Works with any test command (pytest, vitest, jest, go test, cargo test...).
license: MIT
metadata:
  author: Rulestamp
  version: "1.0.0"
---

# Regression Lock

"Fixed, and I added a test" is two claims. The second one is often false: the new test passes with or without the fix, so the bug can come back and nothing turns red. This skill takes the fix out in a throwaway git worktree, runs your test there, puts the fix back, runs it again — and only says **LOCKED** if the test failed without the fix and passed with it.

## When to use
- Right after you fix a bug and write the test for it (uncommitted is fine).
- Before you write "fixed" / "regression test added" in a summary, commit or PR.
- Reviewing someone else's fix commit: `--commit <sha>`.

## Steps
1. Write the test that reproduces the bug **first**, from the bug report's exact input. Not a happy path.
2. Run the lock on your uncommitted fix:
   `node <this-skill-dir>/scripts/lock.mjs --test "<command that runs only the new/changed tests>"`
   Examples: `--test "python -m pytest -q -x tests/test_parser.py"` · `--test "npx vitest run src/parser.test.ts"` · `--test "go test ./parser -run TestIssue812"`
   For a commit: add `--commit <sha>`.
3. Read the verdict:
   - **LOCKED** → keep the test. Put the verdict line in your summary.
   - **NOT LOCKED: also passes WITHOUT the fix** → your test does not touch the bug. Use the exact failing input from the report, assert the exact wrong output you saw, run again.
   - **NOT LOCKED: fails WITH the fix** → read the printed tail. Either the fix is incomplete or the command/environment is broken (missing deps, import path). Fix that, run again.
4. Don't claim "fixed" until you have LOCKED.

## How it works (so you can trust or debug it)
- Uncommitted mode: makes a temporary `git worktree` at `HEAD`, copies your changed **test** files into it (source stays as it was = bug present), runs the command → must fail. Then runs the same command in your real working tree → must pass. Your files are never modified.
- `--commit` mode: worktree at `<sha>^`, checks out the commit's test files on top, runs → must fail; checks out the whole commit, runs → must pass.
- The worktree reuses your `node_modules` / `.venv` (symlink) and puts `src/` and the worktree root first on `PYTHONPATH`, so Python imports the worktree's code, not an installed copy. If your project needs a build step, put it in the command: `--test "npm run build && npx vitest run x.test.ts"`.
- Docs (`CHANGES*`, `*.md`, `*.rst`) are not treated as the fix.
- Exit code: `0` LOCKED · `1` NOT LOCKED · `2` setup problem. `--json` for machine output, `--keep` keeps the worktree to inspect.

## Judge the result
- A timeout or an import error "without fix" is not a lock. Fix the environment first.
- If the command runs a whole file, an unrelated failing test in that file can fake a lock. Point the command at the new test (`-k name`, `-t name`, `-run Name`) when the file is not green on `HEAD`.
- Flaky test? Run the lock twice. A lock you can't repeat is not a lock.

## Don't
- Don't write the test after looking at the fixed output and asserting whatever it prints. Assert what the bug report says should happen.
- Don't weaken the test until it passes "with fix" — run `test-tamper-guard` if you touched old tests.

## Measured (bench/regression-lock/RESULTS.md, 2026-12-20)
- 22 real bug-fix commits in pallets/click (each changes `src/` and `tests/`): the maintainers' new tests were **LOCKED 22/22**.
- On the same 22 bugs, the old version of the test file was **fully green with the bug present in 21 of 21** cases that had one — a green suite said nothing about the bug until the new test existed.
- Same fix + a typical "happy path" regression test (calls the function, asserts something came back): **NOT LOCKED**, caught.
- One lock: 1.5–9 s on click (two pytest runs + worktree).
