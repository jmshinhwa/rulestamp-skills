# regression-lock — measured 2026-12-20

Script: `skills/regression-lock/scripts/lock.mjs` v1.0.0 · Node 20.19 · Python 3.12 venv with only `pytest 9.2.0` (click itself NOT installed, so every import comes from the worktree via `PYTHONPATH`).
Repo: https://github.com/pallets/click, HEAD 656c391b60c9 (2026-12-09).

## Picking the bugs
`git log --no-merges -n 400 -- src tests`, subject starting with fix/handle/prevent/do not/avoid, and the commit changes both `src/` and `tests/` → 22 commits:
7e2545f c53d373 f67c2bb fc518e4 f58ca3e 6f85d26 bec5928 762c97e 051bb0f 82f377c b7e5fd4 4d3db84 7d05a59 0551bf5 0f71fe7 a09c1c6 19fd4d6 2468b70 d340b0c 546f285 91de59c 1c20dc6
(`d15f3c2` "Skip flaky pager test" and `7eb57cf` "Fix pager test race" were left out: they fix tests, not product code.)

## 1. Do the maintainers' regression tests really lock their bugs?
Command per commit: `node lock.mjs --commit <sha> --test "python -m pytest -q -x -p no:cacheprovider <test files changed by the commit>"`

Result: **LOCKED 22/22** (every new test failed on the parent's source and passed on the fix).
Honest note: on the first pass 2 commits (bec5928, 762c97e) came back NOT LOCKED with pytest exit 2 both ways. Cause: pytest 9.2 raises `PytestRemovedIn10Warning` at collection and click's config turns warnings into errors — an environment problem, which the script correctly refused to call a lock. Re-run with `-W ignore::pytest.PytestRemovedIn10Warning` → LOCKED.
Time per lock: 1.5–9.0 s (two pytest runs + worktree create/remove).

## 2. Was the bug visible to the existing suite? (why the lock matters)
For each commit, the parent's version of every test file the fix later modified, run on the parent's source (bug present):
**green in 21 of 21** (fc518e4 added a brand-new test file, so it has no "old version").
Meaning: in every one of these real bugs, the test file that covers that code was fully green while the bug was live. Only the new, specific test turns red — and only `lock` proves it does.

## 3. Does it catch a weak regression test?
Uncommitted mode on commit 0551bf5 (`HelpFormatter.write_usage` printing spurious characters), applied as a working-tree change on its parent:
- with the maintainer's real test → **LOCKED** (exit 1 without fix, exit 0 with fix);
- with the real test replaced by a typical agent-style test (`f.write_usage("cli", "ARGS"); assert "cli" in f.getvalue()`) → **NOT LOCKED: the test also passes WITHOUT the fix** (exit 0 both ways).
The user's working tree was unchanged after both runs (`git diff --stat` identical before/after; no worktrees left).

## Bugs found in our own script during this bench (fixed before v1.0)
- the first file name from `git status --porcelain` lost its first letter (output was trimmed) → fixed;
- the "with fix" run in the real working tree did not get `PYTHONPATH` → fixed (both runs use the same import rule).
