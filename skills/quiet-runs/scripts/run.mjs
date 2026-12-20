#!/usr/bin/env node
// quiet-runs — run a command, keep the full log on disk, and print only what an agent needs:
// pass -> exit code + the summary line(s); fail -> the error lines with a little context + the tail.
// Nothing is thrown away: the full log path is always printed. Zero dependencies. Node >= 18. MIT. Rulestamp.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const argv = process.argv.slice(2);
const dd = argv.indexOf('--');
if (argv.includes('--help') || argv.includes('-h') || dd < 0 || dd === argv.length - 1) {
  console.log(`usage: node run.mjs [--keep 80] [--tail 12] [--log <dir>] [--all] -- <command ...>
  One argument after -- ("npm test && npm run lint") runs through the shell as written (pipes, &&, globs).
  Several arguments (-- pytest -q -k "not slow") are shell-quoted one by one, so your quotes survive. Prints:
    exit 0  -> one status line + the run's own summary line(s)
    exit !0 -> error/failure lines with context (max --keep lines) + the last --tail lines
  The full output is always saved (default: <tmp>/quiet-runs/) and its path printed, so you can grep it.
  --all     print everything (use when the short view was not enough)`);
  process.exit(argv.includes('--help') || argv.includes('-h') ? 0 : 2);
}
const opts = argv.slice(0, dd);
const rest = argv.slice(dd + 1);
const q = (a) => /^[A-Za-z0-9_\/.:=@%+,-]+$/.test(a) ? a : "'" + a.replace(/'/g, "'\\''") + "'";
const cmd = rest.length === 1 || process.platform === 'win32' ? rest.join(' ') : rest.map(q).join(' ');
const num = (f, d) => { const i = opts.indexOf(f); return i >= 0 ? Number(opts[i + 1]) : d; };
const KEEP = num('--keep', 80), TAIL = num('--tail', 12);
const logDir = (() => { const i = opts.indexOf('--log'); return i >= 0 ? opts[i + 1] : path.join(os.tmpdir(), 'quiet-runs'); })();
fs.mkdirSync(logDir, { recursive: true });
const slug = cmd.split(/\s+/).map((w) => w.split('/').pop()).join(' ').replace(/[^A-Za-z0-9]+/g, '-').slice(0, 32).replace(/^-|-$/g, '');
const logPath = path.join(logDir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${slug || 'cmd'}.log`);
const log = fs.createWriteStream(logPath);

const t0 = Date.now();
const env = { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', CI: process.env.CI || '1' };
const child = spawn(cmd, { shell: true, env });
let buf = '';
const onData = (d) => { const s = d.toString(); buf += s; log.write(s); };
child.stdout.on('data', onData);
child.stderr.on('data', onData);
child.on('error', (e) => { buf += `\n[run.mjs] could not start: ${e.message}\n`; });
child.on('close', (code, signal) => {
  log.end();
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  // eslint-disable-next-line no-control-regex
  const lines = buf.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r(?!\n)/g, '\n').split('\n');
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const total = lines.length;
  const exit = code ?? (signal ? 128 : 1);
  if (opts.includes('--all')) { console.log(lines.join('\n')); console.log(`[exit ${exit} · ${secs}s · log: ${logPath}]`); process.exit(exit); }

  const STRONG = /\b\d+\s+(passed|passing|failed|failing|pending|skipped|errors?|warnings?|tests?|specs?|examples?)\b|\bTests?:|Test Files|\bRan \d+ tests?|^OK\b|^ok\s|BUILD SUCCESS|compiled successfully|\bFinished\b|\bDone in\b|Found \d+ errors?|no (errors|issues|problems)/i;
  const SUMMARY = /\b(passed|failed|failing|passing|pending|errors?|warnings?|skipped|xfailed|done|built|compiled|finished|total|success|succeeded)\b|✓|✔|✗|✖/i;
  if (exit === 0) {
    const last = lines.slice(-40).filter((l) => l.trim());
    let sum = last.filter((l) => STRONG.test(l)).slice(-3);
    if (!sum.length) sum = last.filter((l) => SUMMARY.test(l)).slice(-3);
    if (!sum.length) sum = last.slice(-2);
    console.log(`✓ exit 0 · ${secs}s · ${total} lines, ${Math.max(0, total - sum.length)} hidden · log: ${logPath}`);
    for (const l of sum) console.log('  ' + l.trim().slice(0, 300));
    process.exit(0);
  }
  const ERR = /(error|fail(ed|ure|ing)?\b|✗|✖|×|●|panic|exception|traceback|assert|expected|received|actual|not found|no such file|cannot |can't |undefined|denied|refused|timed? ?out|segmentation|^\s*E\s{2,}|^\s+at\s|File ".*", line \d+|\.(py|js|ts|mjs|cjs|tsx|jsx|go|rs|rb|java|kt|c|cc|cpp|h):\d+|^\s*>\s*\d+\s*\||^\s*\^+\s*$|^\s*\d+\)\s)/i;
  // noise: progress bars/dots and stack frames inside dependencies or the runtime
  const NOISE = /^[.sxXFEp·․✓\s]+(\[\s*\d+%\])?\s*$|^\s+at\s.*(\(node:|node_modules|<anonymous>\)?$)|site-packages\/(_pytest|pluggy)|<frozen /;
  const keep = new Set();
  lines.forEach((l, i) => {
    if (!ERR.test(l) || NOISE.test(l)) return;
    for (let j = Math.max(0, i - 1); j <= Math.min(total - 1, i + 2); j++) if (!NOISE.test(lines[j])) keep.add(j);
  });
  let idx = [...keep].sort((a, b) => a - b);
  if (idx.length > KEEP) idx = [...idx.slice(0, Math.ceil(KEEP / 2)), ...idx.slice(-Math.floor(KEEP / 2))];
  for (let j = Math.max(0, total - TAIL); j < total; j++) if (!idx.includes(j) && (!NOISE.test(lines[j]) || j === total - 1)) idx.push(j);
  idx.sort((a, b) => a - b);
  const out = [];
  let prev = -1, seen = new Set();
  for (const i of idx) {
    if (i > prev + 1) out.push(`  … ${i - prev - 1} line(s) hidden …`);
    const l = lines[i].slice(0, 400);
    const key = l.trim();
    // collapse exact repeats (same stack frame printed 20 times)
    if (key && seen.has(key) && key.length > 20) { prev = i; continue; }
    seen.add(key);
    out.push(l);
    prev = i;
  }
  if (prev < total - 1) out.push(`  … ${total - 1 - prev} line(s) hidden …`);
  console.log(out.join('\n'));
  console.log(`✗ exit ${exit}${signal ? ' (' + signal + ')' : ''} · ${secs}s · kept ${idx.length} of ${total} lines · full log: ${logPath}`);
  process.exit(exit);
});
