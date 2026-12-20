#!/usr/bin/env node
// session-handoff — gather the facts a fresh agent session needs (git state, what changed, what failed)
// so the outgoing agent writes HANDOFF.md from facts, not from memory. Zero dependencies. Node >= 18. MIT. Rulestamp.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log(`usage: node handoff.mjs [--since <ref|"3 hours ago">] [--failed "<cmd>"] [--rerun] [--out HANDOFF.md] [--force]
  Prints a HANDOFF.md skeleton: empty sections YOU fill (goal, decisions, next step) + a facts block from git.
  --since   commits to list: a ref (main, abc123) or a time ("3 hours ago"). Default: last 8 commits.
  --failed  the command that is still failing; with --rerun it is run again and its last 15 lines are kept
  --out     write to this file (refuses to overwrite without --force); otherwise print to stdout`);
  process.exit(0);
}
const opt = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const git = (...a) => { try { return execFileSync('git', a, { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 }).toString().trimEnd(); } catch { return ''; } };
const cap = (text, n) => { const l = text ? text.split('\n') : []; return l.length > n ? [...l.slice(0, n), `… ${l.length - n} more`].join('\n') : text; };

const inGit = git('rev-parse', '--is-inside-work-tree') === 'true';
const now = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
const facts = [];
if (inGit) {
  const top = git('rev-parse', '--show-toplevel');
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
  const head = git('log', '-1', '--format=%h %s');
  const ab = git('rev-list', '--left-right', '--count', '@{upstream}...HEAD');
  facts.push(`- repo: ${path.basename(top)} · branch: ${branch} · HEAD: ${head}${ab ? ` · behind/ahead upstream: ${ab.replace(/\s+/, '/')}` : ' · no upstream'}`);
  const since = opt('--since');
  const log = since
    ? (/\d|ago|yesterday|today/i.test(since) && !git('rev-parse', '--verify', '--quiet', since) ? git('log', `--since=${since}`, '--format=%h %s', '-n', '30') : git('log', `${since}..HEAD`, '--format=%h %s', '-n', '30'))
    : git('log', '--format=%h %s', '-n', '8');
  if (log) facts.push(`- commits${since ? ' since ' + since : ' (last 8)'}:\n${cap(log, 30).split('\n').map((l) => '  - ' + l).join('\n')}`);
  const status = git('status', '--short', '--untracked-files=all', '--', '.');
  facts.push(status ? `- uncommitted (git status --short):\n${cap(status, 40).split('\n').map((l) => '  ' + l).join('\n')}` : '- working tree clean');
  const stat = git('diff', 'HEAD', '--stat=100', '--', '.');
  if (stat) facts.push(`- size of uncommitted change (git diff HEAD --stat):\n${cap(stat, 25).split('\n').map((l) => '  ' + l).join('\n')}`);
  const added = git('diff', 'HEAD', '-U0', '--', '.').split('\n').filter((l) => /^\+(?!\+\+)/.test(l) && /\b(TODO|FIXME|XXX|HACK)\b/.test(l));
  if (added.length) facts.push(`- TODO/FIXME added in this change:\n${added.slice(0, 10).map((l) => '  ' + l.slice(1).trim().slice(0, 160)).join('\n')}`);
  const stashes = git('stash', 'list');
  if (stashes) facts.push(`- stashes: ${stashes.split('\n').length} (top: ${stashes.split('\n')[0].slice(0, 100)})`);
} else {
  facts.push(`- not a git repo: ${process.cwd()} (list the files you changed by hand under "Done")`);
}
const failed = opt('--failed');
if (failed) {
  let tail = '';
  if (args.includes('--rerun')) {
    const r = spawnSync(failed, { shell: true, encoding: 'utf8', maxBuffer: 64 << 20, env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', CI: '1' } });
    // eslint-disable-next-line no-control-regex
    const out = ((r.stdout || '') + (r.stderr || '')).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trimEnd().split('\n');
    tail = `\n  exit ${r.status} now · last lines:\n${out.slice(-15).map((l) => '    ' + l.slice(0, 200)).join('\n')}`;
  }
  facts.push(`- still failing: \`${failed}\`${tail}`);
}

const doc = `# HANDOFF — ${now}
Read this file first. Do not re-read the files listed below unless the next step needs them.

## Goal
<one line, in the user's own words — copy, don't paraphrase>

## Done (and how it was checked)
- <thing> — checked by <command / URL / test name>

## Decisions (with the reason)
- <decision> — because <reason>. Rejected: <option> because <reason>.

## Next step (exact)
1. <command to run, or file:line to change>

## Open questions for the user
- <none / question>

## Commands that worked
- \`<command>\`

## Facts (from handoff.mjs, ${now})
${facts.join('\n')}
`;
const out = opt('--out');
if (out) {
  if (fs.existsSync(out) && !args.includes('--force')) { console.error(`${out} exists — pass --force to replace it, or edit it`); process.exit(1); }
  fs.writeFileSync(out, doc);
  console.log(`wrote ${out} (${doc.length} chars ≈ ${Math.round(doc.length / 2.7)} tokens) — now fill the <...> parts`);
} else {
  process.stdout.write(doc);
}
