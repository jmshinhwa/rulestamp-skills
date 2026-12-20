#!/usr/bin/env node
// silent-catch-guard — finds error handling that hides failures, only in lines YOU just added (diff-scoped, so legacy code is not noise).
// Zero dependencies. Node >= 18. MIT, Rulestamp.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const HELP = `usage: node silent.mjs [--base <ref>] [--staged] [--commit <sha>] [--diff-file <path>] [--json]
  default: working tree + staged vs HEAD · exit 0 = no HIGH · 1 = HIGH found · 2 = usage/git error`;
const args = process.argv.slice(2); const o = {};
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '-h' || a === '--help') { console.log(HELP); process.exit(0); }
  else if (a === '--json') o.json = true; else if (a === '--staged') o.staged = true;
  else if (a === '--base') o.base = args[++i]; else if (a === '--commit') o.commit = args[++i];
  else if (a === '--diff-file') o.diffFile = args[++i];
  else { console.error('unknown argument ' + a + '\n' + HELP); process.exit(2); }
}
const git = argv => execFileSync('git', argv, { encoding: 'utf8', maxBuffer: 256 << 20 });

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
  const c = ['-U6', '--no-color', '--no-ext-diff'];
  diff = o.diffFile ? readFileSync(o.diffFile === '-' ? 0 : o.diffFile, 'utf8')
    : o.commit ? git(['show', '--format=', ...c, o.commit])
    : o.staged ? git(['diff', '--cached', ...c]) : git(['diff', ...c, o.base || 'HEAD']) + untrackedDiff();
} catch (e) { console.error('git diff failed: ' + (e.stderr || e.message)); process.exit(2); }

const files = []; let f = null, h = null;
for (const raw of diff.split('\n')) {
  if (raw.startsWith('diff --git ')) { const m = raw.match(/ b\/(.*)$/); f = { path: m ? m[1] : '?', hunks: [] }; files.push(f); h = null; continue; }
  if (!f || raw.startsWith('+++') || raw.startsWith('---')) continue;
  const m = raw.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
  if (m) { h = { n: +m[1], lines: [] }; f.hunks.push(h); continue; }
  if (!h) continue;
  if (raw.startsWith('+')) h.lines.push({ k: '+', t: raw.slice(1), n: h.n++ });
  else if (raw.startsWith(' ')) h.lines.push({ k: ' ', t: raw.slice(1), n: h.n++ });
  else if (raw.startsWith('-')) h.lines.push({ k: '-', t: raw.slice(1), n: 0 });
}

const lang = p => /\.py$/.test(p) ? 'py' : /\.[cm]?[jt]sx?$/.test(p) ? 'js' : /\.go$/.test(p) ? 'go' : /\.rs$/.test(p) ? 'rs' : /\.(sh|bash|zsh)$|(^|\/)(Makefile|Dockerfile)$/.test(p) ? 'sh' : /\.github\/workflows\/.*\.ya?ml$|\.gitlab-ci\.ya?ml$/.test(p) ? 'ci' : /\.(rb)$/.test(p) ? 'rb' : /\.(java|kt|cs)$/.test(p) ? 'jvm' : /\.php$/.test(p) ? 'php' : '';
const TEST = /(^|\/)(tests?|__tests__|spec|e2e|fixtures?)\/|(^|\/)test_[^/]+\.py$|_test\.(py|go)$|\.(test|spec)\.[cm]?[jt]sx?$/i;
const LOUD = /\b(log(ger)?\.\w+|console\.(error|warn|log)|print\s*\(|logging\.\w+|warn(ings)?\.warn|raise\b|throw\b|panic!?\s*\(|sys\.exit|process\.exit|Sentry|captureException|report\w*\(|alert\w*\(|notify\w*\(|metrics?\.\w+|statsd|fail\w*\(|reject\s*\(|errors?\.push|t\.Error|log\.Print|fmt\.Fprint\w*\(\s*os\.Stderr|eprintln!|tracing::|error!\(|warn!\()/;
const out = [];
const add = (sev, id, p, n, msg) => out.push({ sev, id, file: p, line: n, msg });

for (const file of files) {
  const L = lang(file.path); if (!L) continue;
  const inTest = TEST.test(file.path);
  for (const hk of file.hunks) {
    const ls = hk.lines.filter(x => x.k !== '-');
    for (let i = 0; i < ls.length; i++) {
      const x = ls[i]; if (x.k !== '+') continue;
      const t = x.t, next = ls.slice(i + 1, i + 6).map(y => y.t), body = next.join('\n');
      const short = t.trim().slice(0, 90);
      if (L === 'py') {
        const m = t.match(/^(\s*)except\s*(\(?\s*(Exception|BaseException)?[\w.,\s]*\)?)?\s*(as\s+\w+)?\s*:\s*(.*)$/);
        if (m) {
          const broad = !m[2] || /\b(Exception|BaseException)\b/.test(m[2]);
          const inline = m[5].trim();
          // body = following lines indented deeper than the except
          const ind = m[1].length, blk = [];
          if (inline) blk.push(inline);
          else for (const y of next) { const yi = y.match(/^(\s*)/)[1].length; if (y.trim() && yi <= ind) break; if (y.trim()) blk.push(y.trim()); }
          const b = blk.join(' ');
          const silent = /^(pass|\.\.\.|continue|return( None| False| True| \[\]| \{\}| ""| ''| 0| -1)?|break)?$/.test(b);
          if (silent && !LOUD.test(b)) add(broad ? 'HIGH' : 'MED', broad ? 'S1-broad-except-silent' : 'S2-except-silent', file.path, x.n, `${short}  -> ${b || '(empty)'}: the error disappears with no log, no re-raise`);
          else if (broad && !LOUD.test(b) && /return\b/.test(b)) add('MED', 'S3-broad-except-default', file.path, x.n, `${short} -> "${b.slice(0, 50)}": any error becomes a normal-looking value`);
        }
        if (/contextlib\.suppress\s*\(\s*(Exception|BaseException)\s*\)|\bsuppress\s*\(\s*Exception\s*\)/.test(t)) add('HIGH', 'S1-suppress-all', file.path, x.n, short);
        if (/\brequests\.(get|post|put|patch|delete)\s*\(|\bhttpx\.(get|post|put|patch|delete)\s*\(|\burlopen\s*\(/.test(t) && !/raise_for_status|status_code|\.status\b|\.ok\b/.test(t + body)) add('MED', 'S5-http-status-unchecked', file.path, x.n, `${short}: response status never checked in the next lines — a 4xx/5xx or empty 200 flows on as data`);
      }
      if (L === 'js') {
        if (/\bcatch\s*(\(\s*[\w{}\s,]*\))?\s*\{\s*(\/\*.*\*\/|\/\/.*)\s*\}/.test(t)) add('LOW', 'S1-documented-best-effort', file.path, x.n, short + ' (comment says why — check it is true)');
        else if (/\bcatch\s*(\(\s*[\w{}\s,]*\))?\s*\{\s*\}/.test(t)) add('HIGH', 'S1-empty-catch', file.path, x.n, short);
        else if (/\bcatch\s*(\(\s*\w*\s*\))?\s*\{\s*(return( null| undefined| false| true| \[\]| \{\}| ''| ""| 0)?|continue|break)\s*;?\s*\}/.test(t)) add('MED', 'S3-catch-default', file.path, x.n, short + '  — the error turns into a normal-looking value or a silently skipped item');
        else if (/\bcatch\s*(\(\s*\w*\s*\))?\s*\{\s*$/.test(t)) {
          const blk = []; for (const y of next) { if (/^\s*\}/.test(y)) break; blk.push(y.trim()); }
          const b = blk.filter(Boolean).join(' ');
          const tc = t.replace(/^.*?\{/, '').trim(); // a comment right after "catch {" on the same line
          if (b && /^(\/\/.*|\/\*.*\*\/)$/.test(b) || !b && /^(\/\/|\/\*)/.test(tc)) add('LOW', 'S1-documented-best-effort', file.path, x.n, short + ' (comment says why — check it is true)');
          else if (b && /^(return( null| undefined| false| \[\]| \{\}| ''| ""| 0)?;?|continue;?)$/.test(b) && !LOUD.test(b)) add('HIGH', 'S1-catch-silent', file.path, x.n, `${short} ${b}: error swallowed`);
          else if (!b && !/^(\/\/|\/\*)/.test(tc)) add('HIGH', 'S1-empty-catch', file.path, x.n, short);
        }
        if (/\.catch\s*\(\s*(\(\s*\w*\s*\)|\w+)\s*=>\s*(\{\s*\}|null|undefined|false|\[\]|\(\{\}\)|''|""|void 0)\s*\)/.test(t) || /\.catch\s*\(\s*\(\s*\)\s*=>\s*\{\s*\}\s*\)/.test(t) || /\.catch\s*\(\s*(noop|_\.noop|\(\)\s*=>\s*\{\s*\})\s*\)/.test(t)) add('HIGH', 'S1-promise-catch-silent', file.path, x.n, short);
        if (/\.on\s*\(\s*['"]error['"]\s*,\s*(function\s*\(\s*\w*\s*\)|\(\s*\w*\s*\)\s*=>)\s*\{\s*\}\s*\)/.test(t)) add('MED', 'S1-error-event-ignored', file.path, x.n, short);
        if (/\bawait\s+fetch\s*\(|=\s*fetch\s*\(/.test(t) && !/\.ok\b|\.status\b|throwIfNotOk|assertOk/.test(t + body)) add('MED', 'S5-http-status-unchecked', file.path, x.n, `${short}: res.ok/res.status never checked in the next lines`);
      }
      if (L === 'go') {
        if (/^\s*_\s*(,\s*_)?\s*=\s*[\w.]+\(.*\)\s*$/.test(t) && /err|Close|Write|Exec|Do|Send|Remove/.test(t)) add('MED', 'S4-error-discarded', file.path, x.n, short);
        if (/if\s+err\s*!=\s*nil\s*\{\s*$/.test(t)) { const b = (next[0] || '').trim(); if (/^(return( nil)?|continue|\})$/.test(b)) add('HIGH', 'S1-err-ignored', file.path, x.n, `${short} ${b}`); }
      }
      if (L === 'rs' && /\.ok\(\)\s*;|let\s+_\s*=\s*[\w.:]+\(|\.unwrap_or_default\(\)/.test(t)) add('MED', 'S4-error-discarded', file.path, x.n, short);
      if (L === 'rb' && /rescue\s*(=>\s*\w+)?\s*$|rescue\s+(StandardError|Exception)\s*(=>\s*\w+)?\s*$/.test(t) && /^\s*(nil|end)\s*$/.test(next[0] || '')) add('HIGH', 'S1-rescue-silent', file.path, x.n, short);
      if (L === 'php' && /catch\s*\([^)]*\)\s*\{\s*\}/.test(t)) add('HIGH', 'S1-empty-catch', file.path, x.n, short);
      if (L === 'jvm' && /catch\s*\([^)]*\)\s*\{\s*\}/.test(t)) add('HIGH', 'S1-empty-catch', file.path, x.n, short);
      if (L === 'sh' || L === 'ci' || /\b(exec|run|spawn|system|subprocess\.\w+|os\.system|execSync|execFileSync)\s*\(/.test(t)) {
        if (/\|\|\s*(true|:|exit 0)\b/.test(t)) add(L === 'ci' || L === 'sh' ? 'HIGH' : 'MED', 'S6-or-true', file.path, x.n, `${short}: this command can no longer fail`);
        if (/2>\s*\/dev\/null/.test(t) && !/command -v|which |type |test |\[ /.test(t)) add('LOW', 'S6-stderr-dropped', file.path, x.n, `${short}: errors thrown away — fine for probes, bad for real work`);
        if (/^\s*set\s+\+e\b/.test(t)) add('MED', 'S6-set-plus-e', file.path, x.n, short);
      }
      if (L === 'ci' && /continue-on-error\s*:\s*true|allow_failure\s*:\s*true/.test(t)) add('HIGH', 'S6-ci-may-fail', file.path, x.n, short);
    }
  }
  if (inTest) for (const r of out) if (r.file === file.path && r.sev !== 'LOW') { r.sev = 'LOW'; r.msg += ' (test file)'; }
}
const ord = { HIGH: 0, MED: 1, LOW: 2 };
out.sort((a, b) => ord[a.sev] - ord[b.sev] || a.file.localeCompare(b.file) || a.line - b.line);
const high = out.filter(r => r.sev === 'HIGH').length;
if (o.json) console.log(JSON.stringify({ high, findings: out }, null, 1));
else { for (const r of out) console.log(`${r.sev.padEnd(4)} ${r.id}  ${r.file}:${r.line}  ${r.msg}`); console.log(`silent-catch-guard: ${files.length} file(s) in diff · ${high} HIGH ${out.filter(r => r.sev === 'MED').length} MED ${out.filter(r => r.sev === 'LOW').length} LOW`); }
process.exit(high ? 1 : 0);
