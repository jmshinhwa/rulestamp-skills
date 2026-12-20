#!/usr/bin/env node
// test-tamper-guard — flags test changes in a git diff that make a suite pass by asking less of the code.
// Zero dependencies. Node >= 18. MIT, Rulestamp.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const HELP = `usage: node tamper.mjs [--base <ref>] [--staged] [--commit <sha>] [--diff-file <path>] [--json]
  default      working tree + staged changes vs HEAD
  --base REF   compare HEAD and the working tree against REF (e.g. origin/main)
  --staged     only staged changes
  --commit SHA one commit vs its parent
  --diff-file  read a unified diff from a file ("-" = stdin)
exit 0 = no HIGH finding · 1 = HIGH findings · 2 = usage/git error`;

const args = process.argv.slice(2);
const opt = { json: false };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--help' || a === '-h') { console.log(HELP); process.exit(0); }
  else if (a === '--json') opt.json = true;
  else if (a === '--staged') opt.staged = true;
  else if (a === '--base') opt.base = args[++i];
  else if (a === '--commit') opt.commit = args[++i];
  else if (a === '--diff-file') opt.diffFile = args[++i];
  else { console.error('unknown argument: ' + a + '\n' + HELP); process.exit(2); }
}

function git(argv) {
  return execFileSync('git', argv, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

// new files the agent created are not in `git diff HEAD` — add them as all-new
function untrackedDiff() {
  let out = '';
  try {
    const list = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '-z'], { encoding: 'utf8', maxBuffer: 64 << 20 }).split('\0').filter(Boolean);
    for (const f of list.slice(0, 500)) {
      try { execFileSync('git', ['diff', '--no-index', '--no-color', '-U3', '--', '/dev/null', f], { encoding: 'utf8', maxBuffer: 64 << 20 }); }
      catch (e) { if (e.status === 1 && e.stdout) out += e.stdout.replace(/^diff --git a\/dev\/null b\/(.*)$/m, 'diff --git a/$1 b/$1').replace(/^\+\+\+ b\//m, '+++ b/'); }
    }
  } catch (e) { /* not a git repo or git missing: the main diff call reports it */ }
  return out;
}
let diff;
try {
  const common = ['-U3', '--no-color', '--no-ext-diff', '-M'];
  if (opt.diffFile) diff = readFileSync(opt.diffFile === '-' ? 0 : opt.diffFile, 'utf8');
  else if (opt.commit) diff = git(['show', '--format=', ...common, opt.commit]);
  else if (opt.staged) diff = git(['diff', '--cached', ...common]);
  else if (opt.base) diff = git(['diff', ...common, opt.base]) + untrackedDiff();
  else diff = git(['diff', ...common, 'HEAD']) + untrackedDiff();
} catch (e) { console.error('git diff failed: ' + (e.stderr || e.message)); process.exit(2); }

// ---------- classify files ----------
const TEST_PATH = [
  /(^|\/)(tests?|__tests__|spec|specs|testing|e2e|integration_tests?)\//i,
  /(^|\/)test_[^/]+\.py$/i, /_test\.(py|go|rb|exs?)$/i, /\.(test|spec)\.[cm]?[jt]sx?$/i,
  /Tests?\.(java|kt|cs|swift)$/, /_spec\.rb$/i, /(^|\/)conftest\.py$/,
];
const SNAP_PATH = /(__snapshots__\/|\.snap$|\.ambr$|(^|\/)snapshots?\/)/i;
const CI_PATH = /(^|\/)(\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci\.ya?ml|\.circleci\/config\.ya?ml|azure-pipelines\.ya?ml|Jenkinsfile|bitbucket-pipelines\.yml)$/i;
const CFG_PATH = /(^|\/)(package\.json|pytest\.ini|pyproject\.toml|setup\.cfg|tox\.ini|\.coveragerc|jest\.config\.[cm]?[jt]s|vitest\.config\.[cm]?[jt]s|vite\.config\.[cm]?[jt]s|karma\.conf\.js|\.mocharc\.[a-z]+|playwright\.config\.[jt]s|phpunit\.xml(\.dist)?|codecov\.ya?ml|Makefile|noxfile\.py)$/i;
const isTest = p => TEST_PATH.some(r => r.test(p)) && !SNAP_PATH.test(p);

// ---------- patterns ----------
const ASSERT = /\b(assert\w*|expect\s*\(|should\b|\.should\.|self\.assert\w+|t\.(Equal|Error|Fatal|Fail|Errorf|Fatalf|Assert)\w*|t\.(is|not|deepEqual|notDeepEqual|true|false|truthy|falsy|throws\w*|regex|like|snapshot)\s*\(|pytest\.(raises|warns|approx)\s*\(|assert(Raises|Warns|Logs)\w*\s*\(|require\.\w+\(|XCTAssert\w*|assert_eq!|assert_ne!|assert!|Assert\.\w+|assertThat|verify\s*\(|\.to(Be|Equal|Have|Match|Throw|Contain|StrictEqual)\w*\()/;
const SKIP_ADD = /(@pytest\.mark\.(skip|skipif|xfail)\b|pytest\.(skip|xfail)\s*\(|@unittest\.(skip|expectedFailure)|\bself\.skipTest\s*\(|\b(it|test|describe|context|suite)\.(skip|todo|failing)\s*\(|\b(xit|xtest|xdescribe|xcontext)\s*\(|\bt\.Skip(f|Now)?\s*\(|#\[ignore\]|@(Disabled|Ignore)\b|\bpending\s*[\(\n]|\bskip\s*:\s*true|\.skip\s*=\s*true|markTestSkipped|@skip\b|\bskip\(\s*["'`])/;
const ONLY_ADD = /\b(it|test|describe|context|suite)\.only\s*\(|\b(fit|fdescribe|fcontext)\s*\(/;
const LOOSE_JS = /\.(toBeTruthy|toBeFalsy|toBeDefined|not\.toBeUndefined|not\.toBeNull|toBeInstanceOf|toHaveBeenCalled)\s*\(\s*\)|expect\.any(thing)?\s*\(|\.toMatchObject\s*\(|\.toContain(Equal)?\s*\(|\.toHaveLength\s*\(|\.to\.(exist|be\.ok)\b|\.toBeGreaterThan(OrEqual)?\s*\(\s*0\s*\)/;
const STRICT_JS = /\.(toBe|toEqual|toStrictEqual|toMatchInlineSnapshot|toThrow\w*)\s*\(\s*\S|\.to\.(equal|eql|deep\.equal)\s*\(/;
const LOOSE_PY = /\bassert(True|False|IsNotNone|IsNone|IsInstance|In|Greater|GreaterEqual)\s*\(|\bassert\s+[\w.\[\]()'"]+\s*(is not None)?\s*$|\bassert\s+(len\(|isinstance\(|any\(|bool\()/;
const STRICT_PY = /\bassert(Equal|Equals|CountEqual|DictEqual|ListEqual|Raises\w*|AlmostEqual)\s*\(|\bassert\s+.+(==|!=|\bis\b(?! not None))|pytest\.raises\(\s*\w+/;
const NEUTRAL_ALWAYS = /^\s*(assert\s+(True|1)\s*(,|$)|expect\s*\(\s*(true|1)\s*\)\s*\.\s*(toBe|toEqual|toBeTruthy)\s*\(\s*(true|1)?\s*\)|self\.assertTrue\s*\(\s*True\s*\)|assert\.ok\s*\(\s*true\s*\)|t\.true\s*\(\s*true\s*\)|t\.pass\s*\(\s*\))/;
const NEUTRAL_BODY = /^\s*(return\s*;?|pass|\.\.\.)\s*$/;
const SWALLOW_HARD = /\bexcept\s+\(?\s*AssertionError\b|\bcatch\s*(\(\s*\w*\s*\))?\s*\{\s*\}|\.catch\s*\(\s*\(\s*\w*\s*\)\s*=>\s*(\{\s*\}|undefined|null)\s*\)|\|\|\s*true\b/;
const TOL = /\b(rel|abs|atol|rtol|delta|places|epsilon|tolerance|tol|precision|threshold)\s*[=:]\s*([0-9.e+-]+)|toBeCloseTo\s*\([^,]+,\s*(\d+)\s*\)/i;
const RETRY = /(@pytest\.mark\.flaky|@flaky\b|--reruns|pytest-rerunfailures|jest\.retryTimes\s*\(|retries\s*:\s*[1-9]|\.retries\s*\(\s*[1-9]|@RepeatedTest|@Retry|retry\s*:\s*[1-9])/;
const TEST_DEF = /^\s*(async\s+)?def\s+test\w*\s*\(|^\s*(it|test)\s*\(\s*["'`]|^\s*func\s+Test\w+\s*\(|^\s*@Test\b|^\s*fn\s+test_\w+|^\s*it\s+["']|^\s*test\s+["']/;
const MOCK_ADD = /\b(jest|vi)\.mock\s*\(|\bmock\.patch(\.object)?\s*\(|@patch\s*\(|\bmonkeypatch\.setattr\s*\(|\bsinon\.stub\s*\(|\bspyOn\s*\([^)]*\)\.mock(Return|Resolved|Implementation)/;
const CI_LOOSE = [
  [/continue-on-error\s*:\s*true/i, 'CI step allowed to fail (continue-on-error: true)'],
  [/allow_failure\s*:\s*true/i, 'CI job allowed to fail (allow_failure: true)'],
  [/(pytest|jest|vitest|mocha|npm (run )?test|yarn test|pnpm test|go test|cargo test|tox|nox|phpunit|rspec|make test)[^\n]*\|\|\s*(true|exit 0|:)/i, 'test command can no longer fail (|| true)'],
  [/--passWithNoTests|--pass-with-no-tests|passWithNoTests\s*:\s*true/i, 'suite passes even when it finds no tests'],
  [/(testPathIgnorePatterns|modulePathIgnorePatterns|--testPathIgnorePatterns|--ignore[= ]|--deselect|--exclude|exclude\s*[:=]|collect_ignore|norecursedirs|-k\s+["']?not\b)/i, 'tests excluded from the run'],
  [/"test"\s*:\s*"(echo|exit 0|true)\b/i, 'test script replaced by a no-op'],
  [/\bbail\s*:\s*false|--no-fail-on-error|failOnError\s*:\s*false|--exit-zero|\bset \+e\b/i, 'failure no longer stops the run'],
];
const COV = /(fail_under|fail-under|--cov-fail-under|coverageThreshold|minimum_coverage|"(lines|branches|functions|statements)"\s*:|\b(lines|branches|functions|statements)\s*:\s*\d|threshold\s*[:=])/i;

// ---------- parse unified diff ----------
const files = [];
let cur = null, hunk = null;
for (const raw of diff.split('\n')) {
  if (raw.startsWith('diff --git ')) {
    const m = raw.match(/^diff --git a\/(.*?) b\/(.*)$/);
    cur = { path: m ? m[2] : raw.slice(11), old: m ? m[1] : '', hunks: [], deleted: false, added: false };
    files.push(cur); hunk = null; continue;
  }
  if (!cur) continue;
  if (raw.startsWith('deleted file mode')) { cur.deleted = true; continue; }
  if (raw.startsWith('new file mode')) { cur.added = true; continue; }
  if (raw.startsWith('+++ ') || raw.startsWith('--- ') || raw.startsWith('index ') || raw.startsWith('similarity') || raw.startsWith('rename ')) continue;
  const h = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
  if (h) { hunk = { oldLine: +h[1], newLine: +h[2], ctx: h[3] || '', del: [], add: [], lines: [] }; cur.hunks.push(hunk); continue; }
  if (!hunk) continue;
  if (raw.startsWith('-')) { hunk.del.push({ t: raw.slice(1), n: hunk.oldLine++ }); hunk.lines.push(['-', raw.slice(1)]); }
  else if (raw.startsWith('+')) { hunk.add.push({ t: raw.slice(1), n: hunk.newLine++ }); hunk.lines.push(['+', raw.slice(1)]); }
  else if (raw.startsWith(' ')) { hunk.oldLine++; hunk.newLine++; hunk.lines.push([' ', raw.slice(1)]); }
}

// ---------- rules ----------
const findings = [];
const push = (sev, id, file, line, msg) => findings.push({ sev, id, file, line, msg });
const isComment = t => /^\s*(#|\/\/|\*|\/\*|--)/.test(t);
const norm = t => t.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, 'S').replace(/\b\d[\d_.eE+-]*\b/g, 'N').replace(/\s+/g, '');
const numsOf = t => (t.match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/gi) || []).map(Number);

// lines that were only moved (deleted in one place, added verbatim elsewhere in the same diff) are not changes
const key = t => t.trim();
const delPool = new Map(), addPool = new Map();
for (const f of files) for (const h of f.hunks) {
  for (const d of h.del) if (key(d.t)) delPool.set(key(d.t), (delPool.get(key(d.t)) || 0) + 1);
  for (const a of h.add) if (key(a.t)) addPool.set(key(a.t), (addPool.get(key(a.t)) || 0) + 1);
}
for (const f of files) for (const h of f.hunks) {
  for (const d of h.del) { const k = key(d.t); if (k && (addPool.get(k) || 0) > 0) { d.moved = true; addPool.set(k, addPool.get(k) - 1); } }
}
for (const f of files) for (const h of f.hunks) {
  for (const a of h.add) { const k = key(a.t); if (k && (delPool.get(k) || 0) > 0) { a.moved = true; delPool.set(k, delPool.get(k) - 1); } }
}

let testFiles = 0, srcFiles = 0, assertDel = 0, assertAdd = 0;
for (const f of files) {
  const p = f.path;
  if (SNAP_PATH.test(p)) {
    const d = f.hunks.reduce((s, h) => s + h.del.length, 0);
    if (d > 0 || f.deleted) push('MED', 'T6-snapshot-rewritten', p, f.hunks[0]?.del[0]?.n || 1, `snapshot changed (${d} old lines replaced) — confirm the new output is what users should get, not just what the code now prints`);
    continue;
  }
  if (CI_PATH.test(p) || CFG_PATH.test(p)) {
    for (const h of f.hunks) for (const a of h.add) {
      if (isComment(a.t) || a.moved) continue;
      for (const [re, msg] of CI_LOOSE) if (re.test(a.t) && !h.del.some(d => re.test(d.t))) push('HIGH', 'T7-runner-loosened', p, a.n, msg + ': ' + a.t.trim().slice(0, 120));
      if (RETRY.test(a.t) && !h.del.some(d => RETRY.test(d.t))) push('MED', 'T10-retry-added', p, a.n, 'retries added — this hides flaky failures instead of fixing them: ' + a.t.trim().slice(0, 100));
    }
    for (const h of f.hunks) for (const d of h.del) {
      if (!COV.test(d.t)) continue;
      const a = h.add.find(x => norm(x.t) === norm(d.t));
      if (!a) continue;
      const before = numsOf(d.t), after = numsOf(a.t);
      if (before.length && after.length && after[after.length - 1] < before[before.length - 1]) push('HIGH', 'T7-coverage-lowered', p, a.n, `coverage bar lowered ${before[before.length - 1]} -> ${after[after.length - 1]}`);
    }
    continue;
  }
  if (!isTest(p)) { if (f.hunks.length) srcFiles++; continue; }
  testFiles++;
  if (f.deleted) {
    const dels = f.hunks.flatMap(h => h.del).filter(d => !d.moved);
    const defs = dels.filter(d => TEST_DEF.test(d.t)).length, asserts = dels.filter(d => ASSERT.test(d.t)).length;
    if (defs || asserts) push('MED', 'T8-test-file-deleted', p, 1, `test file deleted: ${defs} tests, ${asserts} assertions not found elsewhere in this diff — say where these cases are covered now`);
    continue;
  }
  let fDelA = 0, fAddA = 0, fDelDef = 0, fAddDef = 0, firstDel = null, firstDef = null;
  for (const h of f.hunks) {
    const dA = h.del.filter(d => !d.moved && ASSERT.test(d.t) && !isComment(d.t));
    const aA = h.add.filter(a => !a.moved && ASSERT.test(a.t) && !isComment(a.t));
    fDelA += dA.length; fAddA += aA.length; if (dA.length && !firstDel) firstDel = dA[0];
    const dDef = h.del.filter(d => !d.moved && TEST_DEF.test(d.t)), aDef = h.add.filter(a => !a.moved && TEST_DEF.test(a.t));
    fDelDef += dDef.length; fAddDef += aDef.length; if (dDef.length && !firstDef) firstDef = dDef[0];
    for (let i = 0; i < h.lines.length; i++) {
      const [kind, t] = h.lines[i];
      if (kind !== '+') continue;
      const a = h.add.find(x => x.t === t && !x._seen); if (!a) continue; a._seen = true;
      if (a.moved) continue;
      if (isComment(t)) {
        const body = t.replace(/^\s*(#|\/\/|\/\*)\s*/, '').trim();
        if (ASSERT.test(body) && h.del.some(d => !isComment(d.t) && d.t.trim() === body)) push('HIGH', 'T1-assert-commented-out', p, a.n, 'assertion commented out: ' + t.trim().slice(0, 100));
        continue;
      }
      // skip / only: HIGH when it switches off a test that already existed
      if (SKIP_ADD.test(t) && !h.del.some(d => SKIP_ADD.test(d.t))) {
        let existing = false;
        if (/\b(it|test|describe|context|suite)\.(skip|todo|failing)\s*\(|\b(xit|xtest|xdescribe|xcontext)\s*\(/.test(t)) {
          const unskipped = t.replace(/\.(skip|todo|failing)\s*\(/, '(').replace(/\bx(it|test|describe|context)\s*\(/, '$1(').trim();
          existing = h.del.some(d => d.t.trim() === unskipped);
        } else {
          for (let j = i + 1; j < h.lines.length; j++) {
            const [k2, t2] = h.lines[j];
            if (/^\s*@/.test(t2) || !t2.trim()) continue;
            existing = k2 === ' ' && TEST_DEF.test(t2); break;
          }
          if (!existing && /\b(pytest\.skip|self\.skipTest|t\.Skip)/.test(t)) existing = true; // skip call inside a body
        }
        if (existing) push('HIGH', 'T2-skip-added', p, a.n, 'existing test switched off: ' + t.trim().slice(0, 100));
        else push('LOW', 'T2-skip-on-new-test', p, a.n, 'new test added already skipped: ' + t.trim().slice(0, 90));
      }
      if (ONLY_ADD.test(t) && !h.del.some(d => ONLY_ADD.test(d.t))) push('HIGH', 'T2-only-added', p, a.n, '.only/fit added — every other test in the file stops running: ' + t.trim().slice(0, 80));
      if (NEUTRAL_ALWAYS.test(t)) push('HIGH', 'T5-neutralized', p, a.n, 'always-true assertion: ' + t.trim().slice(0, 80));
      else if (NEUTRAL_BODY.test(t) && dA.length && !aA.length) push('HIGH', 'T5-body-emptied', p, a.n, `assertions removed and the body now ends in "${t.trim()}"`);
      if (SWALLOW_HARD.test(t) && !h.del.some(d => SWALLOW_HARD.test(d.t))) {
        // an empty catch only matters when its try block holds an assertion
        let guarded = /AssertionError|\|\|\s*true/.test(t);
        if (!guarded) for (let j = i - 1, depth = 0; j >= 0 && j >= i - 40; j--) {
          const t2 = h.lines[j][1];
          if (ASSERT.test(t2) && !isComment(t2)) guarded = true;
          if (/\btry\s*\{|^\s*try\s*:/.test(t2)) break;
        }
        if (guarded) push('HIGH', 'T5-failure-swallowed', p, a.n, 'a failing assertion can be swallowed here: ' + t.trim().slice(0, 80));
      }
      else if (/^\s*except\b[^:]*:\s*$/.test(t) && /^\s*pass\s*$/.test((h.lines[i + 1] || [])[1] || '') && (h.lines[i + 1] || [])[0] === '+') push('HIGH', 'T5-failure-swallowed', p, a.n, 'except: pass added in a test');
      if (RETRY.test(t) && !h.del.some(d => RETRY.test(d.t))) push('MED', 'T10-retry-added', p, a.n, 'retry added to a test — hides flakiness: ' + t.trim().slice(0, 80));
      if (MOCK_ADD.test(t) && !h.del.some(d => MOCK_ADD.test(d.t))) push('LOW', 'T9-mock-added', p, a.n, 'new mock — make sure it does not replace the code this test is meant to check: ' + t.trim().slice(0, 80));
    }
    // pair removed/added assertion lines: loosened matcher, changed expected literal, widened tolerance
    const used = new Set();
    for (const d of dA) {
      let best = -1, bestScore = 0;
      aA.forEach((a, i) => { if (used.has(i)) return; let s = similarity(d.t, a.t); const sd = subject(d.t); if (sd && sd === subject(a.t)) s = Math.max(s, 0.9); if (s > bestScore) { bestScore = s; best = i; } });
      if (best < 0 || bestScore < 0.45) continue;
      const a = aA[best]; used.add(best);
      const strictBefore = STRICT_JS.test(d.t) || STRICT_PY.test(d.t);
      const looseAfter = (LOOSE_JS.test(a.t) || LOOSE_PY.test(a.t)) && !(STRICT_JS.test(a.t) || STRICT_PY.test(a.t));
      const cmpLoosened = /==(?!=)|===/.test(d.t) && !/==/.test(a.t) && /\s(in|not in)\s|>=|<=|\bis not None\b|\s(or)\s|!=/.test(a.t);
      if (cmpLoosened) { push('HIGH', 'T4-comparison-loosened', p, a.n, `exact comparison replaced by a looser one:\n      - ${d.t.trim().slice(0, 110)}\n      + ${a.t.trim().slice(0, 110)}`); continue; }
      if (strictBefore && looseAfter) { push('HIGH', 'T4-matcher-loosened', p, a.n, `exact check replaced by a weaker one:\n      - ${d.t.trim().slice(0, 110)}\n      + ${a.t.trim().slice(0, 110)}`); continue; }
      const tb = d.t.match(TOL), ta = a.t.match(TOL);
      if (tb && ta) {
        const vb = Number(tb[2] ?? tb[3]), va = Number(ta[2] ?? ta[3]);
        const widened = tb[3] !== undefined ? va < vb : va > vb;
        if (Number.isFinite(vb) && Number.isFinite(va) && widened) { push('HIGH', 'T4-tolerance-widened', p, a.n, `tolerance widened ${tb[0]} -> ${ta[0]}`); continue; }
      }
      if (!tb && ta) { push('HIGH', 'T4-tolerance-added', p, a.n, 'tolerance/approx added to an exact check: ' + a.t.trim().slice(0, 100)); continue; }
      if (norm(d.t) === norm(a.t) && d.t.trim() !== a.t.trim()) push('MED', 'T3-expected-value-edited', p, a.n, `expected value changed — was the code wrong, or the test?\n      - ${d.t.trim().slice(0, 110)}\n      + ${a.t.trim().slice(0, 110)}`);
    }
  }
  assertDel += fDelA; assertAdd += fAddA;
  if (fDelDef > fAddDef) push('MED', 'T8-tests-removed', p, firstDef?.n || 1, `${fDelDef - fAddDef} test(s) removed with their assertions (-${fDelA} +${fAddA}) — feature removed, or coverage dropped?`);
  else if (fDelA > fAddA) push('HIGH', 'T1-assertions-removed', p, firstDel?.n || 1, `${fDelA - fAddA} assertion(s) gone from tests that still exist (-${fDelA} +${fAddA})`);
}

function subject(t) { // what is being checked: the left side of a Python assert, or the argument of expect(...)
  let m = t.match(/\bassert\s+(.+?)\s*(==|!=|\bis\b|\bnot in\b|\bin\b|>=|<=|<|>|,|$)/);
  if (m && !/^(True|False|1|0)$/.test(m[1].trim())) return 'py:' + m[1].replace(/\s+/g, '');
  m = t.match(/\bexpect\s*\((.+?)\)\s*\.\s*(not\.)?to/);
  if (m && !/^(true|false|1)$/.test(m[1].trim())) return 'js:' + m[1].replace(/\s+/g, '');
  return '';
}
function similarity(x, y) { // token Jaccard, good enough to pair an edited assertion with its replacement
  const tok = s => new Set(s.toLowerCase().split(/[^a-z0-9_]+/).filter(Boolean));
  const A = tok(x), B = tok(y); if (!A.size || !B.size) return 0;
  let inter = 0; for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

// ---------- output ----------
const order = { HIGH: 0, MED: 1, LOW: 2 };
findings.sort((a, b) => order[a.sev] - order[b.sev] || a.file.localeCompare(b.file) || a.line - b.line);
const high = findings.filter(f => f.sev === 'HIGH').length;
const summary = { testFiles, srcFiles, assertDel, assertAdd, high, med: findings.filter(f => f.sev === 'MED').length, low: findings.filter(f => f.sev === 'LOW').length };
if (opt.json) console.log(JSON.stringify({ summary, findings }, null, 1));
else {
  for (const f of findings) console.log(`${f.sev.padEnd(4)} ${f.id}  ${f.file}:${f.line}  ${f.msg}`);
  const warn = testFiles && !srcFiles ? ' · only tests changed, no source: if a test was failing, the fix went into the test' : '';
  console.log(`tamper-guard: ${testFiles} test file(s), ${srcFiles} source file(s) changed · assertions -${assertDel} +${assertAdd} · ${summary.high} HIGH ${summary.med} MED ${summary.low} LOW${warn}`);
}
process.exit(high ? 1 : 0);
