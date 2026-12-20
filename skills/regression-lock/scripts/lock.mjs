#!/usr/bin/env node
// regression-lock — proves a bug-fix test FAILS without the fix and PASSES with it.
// A test that passes both ways does not protect you from the bug coming back.
// Zero dependencies. Node >= 18. MIT, Rulestamp.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, symlinkSync, readFileSync, writeFileSync, mkdirSync, copyFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

const HELP = `usage: node lock.mjs --test "<command>" [--commit <sha>] [--timeout 600] [--json]
  default         uncommitted fix: tests from the working tree are run against HEAD's source (fix removed), then against the working tree
  --commit SHA    a committed fix: the commit's tests are run against SHA^ source, then against SHA
  --test CMD      command that runs the new/changed tests, e.g. "python -m pytest -q tests/test_x.py" or "npx vitest run src/x.test.ts"
  --tests GLOB..  (optional) extra paths to treat as test files (default: tests/, __tests__/, *_test.*, *.test.*, *.spec.*)
  --keep          keep the temporary worktree for inspection
exit 0 = LOCKED (fails without fix, passes with it) · 1 = NOT LOCKED · 2 = usage/setup error`;

const a = process.argv.slice(2); const o = { timeout: 600, tests: [] };
for (let i = 0; i < a.length; i++) {
  const x = a[i];
  if (x === '-h' || x === '--help') { console.log(HELP); process.exit(0); }
  else if (x === '--test') o.test = a[++i];
  else if (x === '--commit') o.commit = a[++i];
  else if (x === '--timeout') o.timeout = +a[++i];
  else if (x === '--json') o.json = true;
  else if (x === '--keep') o.keep = true;
  else if (x === '--tests') { while (a[i + 1] && !a[i + 1].startsWith('--')) o.tests.push(a[++i]); }
  else { console.error('unknown argument ' + x + '\n' + HELP); process.exit(2); }
}
if (!o.test) { console.error(HELP); process.exit(2); }

const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 << 20 }).trim();
let root; try { root = git(['rev-parse', '--show-toplevel']); } catch { console.error('not inside a git repository'); process.exit(2); }
const TEST = [/(^|\/)(tests?|__tests__|spec|specs|e2e)\//i, /(^|\/)test_[^/]+\.py$/i, /_test\.(py|go|rb)$/i, /\.(test|spec)\.[cm]?[jt]sx?$/i, /Tests?\.(java|kt|cs)$/, /(^|\/)conftest\.py$/, /__snapshots__\//];
const isTest = p => TEST.some(r => r.test(p)) || o.tests.some(t => p === t || p.startsWith(t.replace(/\/?$/, '/')));

function run(cmd, cwd, extraEnv) {
  const t0 = Date.now();
  const r = spawnSync(cmd, { cwd, shell: true, encoding: 'utf8', timeout: o.timeout * 1000, env: { ...process.env, ...extraEnv }, maxBuffer: 64 << 20 });
  const out = (r.stdout || '') + (r.stderr || '');
  return { code: r.status, timedOut: r.error?.code === 'ETIMEDOUT', secs: (Date.now() - t0) / 1000, tail: out.trim().split('\n').slice(-8).join('\n') };
}
// make the temporary worktree import ITS source, not an installed copy, and reuse installed deps
function linkDeps(wt) {
  for (const d of ['node_modules', '.venv', 'venv', 'vendor']) {
    const src = join(root, d);
    if (existsSync(src) && !existsSync(join(wt, d))) try { symlinkSync(src, join(wt, d)); } catch {}
  }
  return pyEnv(wt);
}
function pyEnv(dir) {
  const py = [join(dir, 'src'), dir].filter(existsSync).join(':');
  return { PYTHONPATH: py + (process.env.PYTHONPATH ? ':' + process.env.PYTHONPATH : ''), PYTHONDONTWRITEBYTECODE: '1' };
}
const DOC = /(^|\/)(CHANGES|CHANGELOG|HISTORY|NEWS|README|AUTHORS)[^/]*$|\.(md|rst|txt|adoc)$/i;

let before, after, changedTests, changedSrc, wt;
try {
  if (o.commit) {
    const sha = git(['rev-parse', o.commit]);
    const files = git(['diff', '--name-only', '--no-renames', sha + '^', sha]).split('\n').filter(Boolean);
    changedTests = files.filter(isTest); changedSrc = files.filter(f => !isTest(f) && !DOC.test(f));
    if (!changedTests.length) { console.error('this commit changes no test files — nothing to lock'); process.exit(2); }
    if (!changedSrc.length) { console.error('this commit changes only tests — no fix to remove'); process.exit(2); }
    wt = mkdtempSync(join(tmpdir(), 'reglock-'));
    git(['worktree', 'add', '--detach', '-q', wt, sha + '^'], root);
    const env = linkDeps(wt);
    // bring the new tests onto the old source (deleted test files stay deleted)
    for (const f of changedTests) {
      const exists = spawnSync('git', ['cat-file', '-e', `${sha}:${f}`], { cwd: root }).status === 0;
      if (exists) { git(['checkout', sha, '--', f], wt); }
    }
    before = run(o.test, wt, env);
    git(['checkout', sha, '--', '.'], wt);
    after = run(o.test, wt, env);
  } else {
    const st = execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean).map(l => ({ x: l.slice(0, 2), p: l.slice(3).replace(/^"|"$/g, '').split(' -> ').pop() }));
    changedTests = st.filter(s => isTest(s.p)).map(s => s.p); changedSrc = st.filter(s => !isTest(s.p) && !DOC.test(s.p)).map(s => s.p);
    if (!changedTests.length) { console.error('no changed test files in the working tree — write the test that reproduces the bug first'); process.exit(2); }
    if (!changedSrc.length) { console.error('no changed source files — there is no fix to remove'); process.exit(2); }
    wt = mkdtempSync(join(tmpdir(), 'reglock-'));
    git(['worktree', 'add', '--detach', '-q', wt, 'HEAD'], root);
    const env = linkDeps(wt);
    for (const f of changedTests) {
      const src = join(root, f), dst = join(wt, f);
      if (existsSync(src) && statSync(src).isFile()) { mkdirSync(dirname(dst), { recursive: true }); copyFileSync(src, dst); }
    }
    before = run(o.test, wt, env);
    after = run(o.test, root, pyEnv(root));
  }
} catch (e) {
  console.error('setup failed: ' + (e.stderr?.toString() || e.message));
  cleanup(); process.exit(2);
}
function cleanup() {
  if (wt && !o.keep) { try { git(['worktree', 'remove', '--force', wt], root); } catch { rmSync(wt, { recursive: true, force: true }); try { git(['worktree', 'prune'], root); } catch {} } }
}
cleanup();

if ([126, 127].includes(before.code) || [126, 127].includes(after.code)) {
  console.error(`setup problem: the test command was not found or not executable (exit ${before.code}/${after.code}). Check --test, e.g. use python3 or the venv path.\n` + before.tail);
  process.exit(2);
}
const failedBefore = before.code !== 0 && !before.timedOut;
const passedAfter = after.code === 0;
const locked = failedBefore && passedAfter;
let verdict, why;
if (locked) { verdict = 'LOCKED'; why = 'the test fails without the fix and passes with it'; }
else if (!failedBefore && passedAfter) { verdict = 'NOT LOCKED'; why = 'the test also passes WITHOUT the fix — it would not catch this bug coming back'; }
else if (!passedAfter) { verdict = 'NOT LOCKED'; why = 'the test fails WITH the fix — fix or test is wrong'; }
else { verdict = 'NOT LOCKED'; why = 'the run without the fix timed out — cannot tell'; }

const res = { verdict, why, tests: changedTests, source: changedSrc, without_fix: { exit: before.code, secs: before.secs }, with_fix: { exit: after.code, secs: after.secs } };
if (o.json) console.log(JSON.stringify(res, null, 1));
else {
  console.log(`${verdict}: ${why}`);
  console.log(`  without fix: exit ${before.code}${before.timedOut ? ' (timeout)' : ''} in ${before.secs.toFixed(1)}s · with fix: exit ${after.code} in ${after.secs.toFixed(1)}s`);
  console.log(`  tests: ${changedTests.join(', ')}`);
  console.log(`  fix:   ${changedSrc.slice(0, 6).join(', ')}${changedSrc.length > 6 ? ` (+${changedSrc.length - 6})` : ''}`);
  if (!locked) console.log('  --- last lines without fix ---\n' + before.tail.split('\n').map(l => '  ' + l).join('\n'));
  if (!passedAfter) console.log('  --- last lines with fix ---\n' + after.tail.split('\n').map(l => '  ' + l).join('\n'));
}
process.exit(locked ? 0 : 1);
