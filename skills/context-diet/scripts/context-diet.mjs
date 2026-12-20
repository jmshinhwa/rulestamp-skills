#!/usr/bin/env node
// context-diet — measure the instruction files an AI coding agent loads on EVERY turn
// (CLAUDE.md + imports + rules, AGENTS.md, GEMINI.md, Cursor always-apply rules),
// then point at the parts that can move out: duplicates, dated history, long reference blocks.
// Zero dependencies. Node >= 18. MIT. Rulestamp.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log(`usage: node context-diet.mjs [dir=.] [--home] [--agent claude|codex|cursor|gemini|all] [--json]
  dir       folder you start the agent in (default: current folder)
  --home    also count user-level files (~/.claude/CLAUDE.md, ~/.claude/rules, auto-memory MEMORY.md,
            ~/.codex/AGENTS.md, ~/.gemini/GEMINI.md)
  --agent   which agent's load rules to apply (default: all that have files)
  --repo-only  ignore instruction files above the git root (measure only what the repo ships)
  --json    machine output
Token numbers are estimates calibrated against Anthropic count_tokens (claude-opus-5-5, 2026-12-20):
English prose ~2.7 chars/token, code ~2.4, JSON/lock/minified ~1.6-1.8, Korean/CJK ~1.6 tokens per character
(within +-10% on our 7 calibration files).
The old "chars/4" rule undercounts these files by about 1.5x.`);
  process.exit(0);
}
const flag = (f) => args.includes(f);
const opt = (f, d) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1] === '--agent'));
const START = path.resolve(positional[0] || '.');
const HOME = os.homedir();
const WANT = opt('--agent', 'all');
const JSON_OUT = flag('--json');
if (!fs.existsSync(START) || !fs.statSync(START).isDirectory()) { console.error('not a folder: ' + START); process.exit(2); }

// ---------- token estimate ----------
function estTokens(text, kind = 'prose') {
  let ascii = 0, cjk = 0, other = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0);
    if (c < 128) ascii++;
    else if ((c >= 0x1100 && c <= 0x11ff) || (c >= 0x3000 && c <= 0x9fff) || (c >= 0xac00 && c <= 0xd7af) || (c >= 0xf900 && c <= 0xfaff)) cjk++;
    else other++;
  }
  const r = kind === 'data' ? 1.7 : kind === 'code' ? 2.4 : 2.7;
  return Math.round(ascii / r + cjk * 1.6 + other * 1.0);
}
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const rel = (p) => { const r = path.relative(START, p); return r.startsWith('..') || path.isAbsolute(r) ? p.replace(HOME, '~') : (r || '.'); };

function gitRoot(d) {
  let cur = d;
  for (;;) {
    if (fs.existsSync(path.join(cur, '.git'))) return cur;
    const up = path.dirname(cur);
    if (up === cur) return null;
    cur = up;
  }
}
const GIT_ROOT = gitRoot(START);
// directories from the top (below filesystem root) down to START
function ancestors(d, stopAt) {
  const out = [];
  let cur = d;
  for (;;) {
    out.unshift(cur);
    if (stopAt && cur === stopAt) break;
    const up = path.dirname(cur);
    if (up === cur) break;
    cur = up;
  }
  return out.filter((x) => x !== path.parse(x).root); // Claude Code skips the filesystem root
}

// ---------- @imports (Claude Code / Gemini CLI style) ----------
function stripCode(text) {
  // drop fenced blocks and inline code spans: imports inside them are not followed
  return text.replace(/```[\s\S]*?```/g, '').replace(/~~~[\s\S]*?~~~/g, '').replace(/`[^`\n]*`/g, '');
}
function importsOf(file, text) {
  const out = [];
  const re = /(^|[\s(])@((?:~\/|\/|\.{1,2}\/)?[^\s`'"()<>]+)/g;
  let m;
  const t = stripCode(text);
  while ((m = re.exec(t))) {
    let p = m[2].replace(/\\ /g, ' ').replace(/[.,;:!?]+$/, '');
    if (!/[./]/.test(p)) continue; // @someone, @types without a path shape
    const abs = p.startsWith('~/') ? path.join(HOME, p.slice(2)) : path.isAbsolute(p) ? p : path.resolve(path.dirname(file), p);
    if (isFile(abs)) out.push(abs);
  }
  return [...new Set(out)];
}
function withImports(files, maxHops = 4) {
  const seen = new Map(); // abs -> {via, hop}
  const walk = (f, via, hop) => {
    if (seen.has(f) || hop > maxHops) return;
    seen.set(f, { via, hop });
    const t = read(f);
    if (t == null) return;
    for (const imp of importsOf(f, t)) walk(imp, f, hop + 1);
  };
  for (const f of files) walk(f, null, 0);
  return [...seen.entries()].map(([file, v]) => ({ file, via: v.via, hop: v.hop }));
}
function frontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  return m ? m[1] : '';
}
function listFiles(dir, test, depth = 6, out = []) {
  if (depth < 0 || !isDir(dir)) return out;
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    if (e.name === 'node_modules' || e.name === '.git' || e.name === 'vendor' || e.name === 'dist' || e.name === 'build' || e.name === '.venv') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) listFiles(p, test, depth - 1, out);
    else if (test(p, e.name)) out.push(p);
  }
  return out;
}

// ---------- per-agent load sets ----------
const sets = {};
const onDemand = [];
// Claude Code
{
  const top = [];
  const dirs = ancestors(START, flag('--repo-only') ? (GIT_ROOT || START) : null);
  let hasClaude = false;
  if (flag('--home')) {
    const u = path.join(HOME, '.claude', 'CLAUDE.md');
    if (isFile(u)) top.push(u);
    for (const r of listFiles(path.join(HOME, '.claude', 'rules'), (p) => p.endsWith('.md'), 4)) {
      if (!/^paths\s*:/m.test(frontmatter(read(r) || ''))) top.push(r); else onDemand.push({ agent: 'claude', file: r, why: 'rule with paths: loads when matching files are touched' });
    }
  }
  for (const d of dirs) {
    for (const n of ['CLAUDE.md', path.join('.claude', 'CLAUDE.md'), 'CLAUDE.local.md']) {
      const p = path.join(d, n);
      if (isFile(p)) { top.push(p); hasClaude = true; }
    }
  }
  for (const r of listFiles(path.join(START, '.claude', 'rules'), (p) => p.endsWith('.md'), 4)) {
    if (!/^paths\s*:/m.test(frontmatter(read(r) || ''))) top.push(r); else onDemand.push({ agent: 'claude', file: r, why: 'rule with paths: loads when matching files are touched' });
  }
  if (!hasClaude) {
    for (const d of dirs) { const a = path.join(d, 'AGENTS.md'); if (isFile(a)) top.push(a); }
  }
  if (flag('--home')) {
    const slug = START.replace(/[^A-Za-z0-9]/g, '-');
    const mem = path.join(HOME, '.claude', 'projects', slug, 'memory', 'MEMORY.md');
    if (isFile(mem)) top.push(mem);
  }
  if (top.length) sets.claude = withImports(top);
  // subfolder CLAUDE.md files load on demand
  for (const f of listFiles(START, (p, n) => n === 'CLAUDE.md' || n === 'CLAUDE.local.md', 6)) {
    if (path.dirname(f) !== START && !f.includes(`${path.sep}.claude${path.sep}`)) onDemand.push({ agent: 'claude', file: f, why: 'subfolder CLAUDE.md: loads once a file in that folder is read' });
  }
}
// Codex CLI: AGENTS.override.md or AGENTS.md per folder, git root -> start, 32 KiB budget (project_doc_max_bytes)
{
  const files = [];
  if (flag('--home')) { const h = path.join(HOME, '.codex', 'AGENTS.override.md'); const g = path.join(HOME, '.codex', 'AGENTS.md'); if (isFile(h)) files.push(h); else if (isFile(g)) files.push(g); }
  for (const d of ancestors(START, GIT_ROOT || START)) {
    const o = path.join(d, 'AGENTS.override.md'), a = path.join(d, 'AGENTS.md');
    if (isFile(o)) files.push(o); else if (isFile(a)) files.push(a);
  }
  if (files.length) sets.codex = files.map((file) => ({ file, via: null, hop: 0 }));
}
// Cursor: .cursor/rules/**/*.mdc with alwaysApply: true, legacy .cursorrules, root AGENTS.md
{
  const files = [];
  const root = GIT_ROOT || START;
  for (const r of listFiles(path.join(root, '.cursor', 'rules'), (p) => p.endsWith('.mdc') || p.endsWith('.md'), 4)) {
    const fm = frontmatter(read(r) || '');
    if (/alwaysApply\s*:\s*true/.test(fm)) files.push(r);
    else onDemand.push({ agent: 'cursor', file: r, why: 'rule without alwaysApply: attached by glob/description' });
  }
  if (isFile(path.join(root, '.cursorrules'))) files.push(path.join(root, '.cursorrules'));
  if (isFile(path.join(root, 'AGENTS.md'))) files.push(path.join(root, 'AGENTS.md'));
  if (files.length) sets.cursor = files.map((file) => ({ file, via: null, hop: 0 }));
}
// Gemini CLI: GEMINI.md from project root down to start (+ ~/.gemini/GEMINI.md), @imports followed
{
  const files = [];
  if (flag('--home')) { const g = path.join(HOME, '.gemini', 'GEMINI.md'); if (isFile(g)) files.push(g); }
  for (const d of ancestors(START, GIT_ROOT || START)) { const g = path.join(d, 'GEMINI.md'); if (isFile(g)) files.push(g); }
  if (files.length) sets.gemini = withImports(files);
}
const agents = Object.keys(sets).filter((a) => WANT === 'all' || a === WANT);

// ---------- analysis ----------
const kindOf = (f) => (/\.(json|lock|ya?ml|csv|tsv)$/i.test(f) ? 'data' : /\.(js|ts|py|go|rs|sh|mjs|cjs|tsx|jsx)$/i.test(f) ? 'code' : 'prose');
const fileInfo = new Map();
function info(f) {
  if (fileInfo.has(f)) return fileInfo.get(f);
  const t = read(f) || '';
  const o = { file: f, bytes: Buffer.byteLength(t), tokens: estTokens(t, kindOf(f)), text: t };
  fileInfo.set(f, o);
  return o;
}
const DATE = /\b(19|20)\d\d-\d\d-\d\d\b|\b\d{1,2}\/\d{1,2}(\s|\b)(?=[\s~(]*\d{0,2}[:~시h]|\s|$|[)·,])|\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? \d{1,2}\b|\d{1,2}월\s?\d{1,2}일|\b\d{1,2}:\d\d ?(KST|UTC|Z)\b|\d\d:\d\dZ\b/;
function sections(text) {
  const lines = text.split(/\r?\n/);
  const out = [];
  let cur = { title: '(top)', start: 1, lines: [] };
  lines.forEach((l, i) => {
    if (/^#{1,6}\s/.test(l)) { if (cur.lines.length) out.push(cur); cur = { title: l.replace(/^#+\s*/, '').slice(0, 70), start: i + 1, lines: [] }; }
    cur.lines.push(l);
  });
  if (cur.lines.length) out.push(cur);
  return out;
}
const QUOTE = /["“「][^"”」]{40,}["”」]/;
function analyse(files) {
  const paras = new Map();       // normalized text -> [{file, line}]
  const findings = [];
  const flagged = [];            // {file, from, to} line ranges already counted as movable
  for (const { file } of files) {
    const fi = info(file);
    const t = fi.text;
    const lines = t.split(/\r?\n/);
    // paragraphs (blank-line separated) and long single lines, with their start line
    let start = 0;
    for (let i = 0; i <= lines.length; i++) {
      if (i === lines.length || !lines[i].trim()) {
        if (i > start) {
          const block = lines.slice(start, i);
          const units = block.length === 1 ? [[block[0], start]] : [[block.join('\n'), start], ...block.map((l, j) => [l, start + j]).filter(([l]) => l.length >= 100)];
          for (const [u, ln] of units) {
            const norm = u.replace(/\s+/g, ' ').trim().toLowerCase();
            if (norm.length < 80) continue;
            if (!paras.has(norm)) paras.set(norm, []);
            paras.get(norm).push({ file, line: ln + 1 });
          }
        }
        start = i + 1;
      }
    }
    for (const s of sections(t)) {
      const body = s.lines.join('\n');
      const tok = estTokens(body, kindOf(file));
      const nonEmpty = s.lines.filter((l) => l.trim());
      const dated = nonEmpty.filter((l) => DATE.test(l)).length;
      const quoted = nonEmpty.filter((l) => QUOTE.test(l)).length;
      const end = s.start + s.lines.length - 1;
      if (tok >= 150 && nonEmpty.length >= 3 && dated / nonEmpty.length >= 0.4) {
        if (quoted / nonEmpty.length >= 0.25) findings.push({ type: 'dated-quotes', file, line: s.start, title: s.title, tokens: tok, note: `${quoted} quoted line(s) with dates — someone's exact words: keep ONE copy word for word, drop repeats elsewhere` });
        else { findings.push({ type: 'history', file, line: s.start, title: s.title, tokens: tok, note: `${dated}/${nonEmpty.length} lines carry a date — reads like a log, not a rule` }); flagged.push({ file, from: s.start, to: end }); }
      } else if (tok >= 1500) findings.push({ type: 'long-section', file, line: s.start, title: s.title, tokens: tok, note: 'long section loaded every turn — keep the rule line, move the detail to a file read on demand' });
    }
    const fence = /```[^\n]*\n([\s\S]*?)```/g;
    let m;
    while ((m = fence.exec(t))) {
      const tok = estTokens(m[1], 'code');
      const ln = t.slice(0, m.index).split('\n').length;
      if (tok >= 300) { findings.push({ type: 'code-block', file, line: ln, title: 'fenced block', tokens: tok, note: 'long example/reference block — point to a file instead' }); flagged.push({ file, from: ln, to: ln + m[0].split('\n').length }); }
    }
    const quotes = lines.filter((l) => QUOTE.test(l)).length;
    if (quotes) findings.push({ type: 'verbatim', file, line: 0, title: '', tokens: 0, note: `${quotes} line(s) hold quoted words — keep them word for word (move, never paraphrase or delete without asking)` });
  }
  const inFlagged = (f, ln) => flagged.some((r) => r.file === f && ln >= r.from && ln <= r.to);
  let dupTokens = 0, dupOutside = 0;
  const dups = [];
  for (const [norm, where] of paras) {
    if (where.length < 2) continue;
    const each = estTokens(norm);
    const tok = each * (where.length - 1);
    dupTokens += tok;
    dupOutside += where.slice(1).filter((w) => !inFlagged(w.file, w.line)).length * each;
    dups.push({ tokens: tok, copies: where.length, files: [...new Set(where.map((w) => rel(w.file)))], sample: norm.slice(0, 90) });
  }
  dups.sort((a, b) => b.tokens - a.tokens);
  const movable = dupOutside + findings.filter((f) => f.type === 'history' || f.type === 'code-block').reduce((s, f) => s + f.tokens, 0);
  return { findings, dups, dupTokens, movable };
}

const report = { start: START, gitRoot: GIT_ROOT, agents: {}, onDemand: onDemand.map((o) => ({ ...o, file: rel(o.file), tokens: info(o.file).tokens })) };
for (const a of agents) {
  const files = sets[a];
  let total = files.reduce((s, f) => s + info(f.file).tokens, 0);
  let bytes = files.reduce((s, f) => s + info(f.file).bytes, 0);
  const extra = {};
  if (a === 'codex') {
    extra.budgetBytes = 32768; extra.cutBytes = Math.max(0, bytes - 32768);
    if (extra.cutBytes) { // which headings fall past the budget (files are joined in load order)
      let used = 0; const lost = [];
      for (const f of files) {
        for (const line of info(f.file).text.split('\n')) {
          used += Buffer.byteLength(line) + 1;
          if (used > 32768 && /^#{1,6}\s/.test(line)) lost.push(`${rel(f.file)}: ${line.replace(/^#+\s*/, '').slice(0, 60)}`);
        }
      }
      extra.lostHeadings = lost;
    }
  }
  const an = analyse(files);
  report.agents[a] = {
    tokensPerTurn: total, bytes, ...extra,
    files: files.map((f) => ({ file: rel(f.file), tokens: info(f.file).tokens, bytes: info(f.file).bytes, importedFrom: f.via ? rel(f.via) : null })),
    duplicateTokens: an.dupTokens, movableTokens: Math.min(an.movable, total), duplicates: an.dups.slice(0, 8),
    findings: an.findings.map((x) => ({ ...x, file: rel(x.file) })),
  };
}

if (JSON_OUT) { console.log(JSON.stringify(report, null, 1)); process.exit(0); }
const k = (n) => (n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n));
if (!agents.length) { console.log(`no always-loaded instruction files found from ${START}${flag('--home') ? '' : ' (add --home to include user-level files)'}`); process.exit(0); }
const printedSets = new Map();
for (const a of agents) {
  const r = report.agents[a];
  console.log(`\n${a.toUpperCase()}  ~${k(r.tokensPerTurn)} tokens sent with every turn (${r.files.length} file${r.files.length > 1 ? 's' : ''}, ${k(r.bytes)} bytes)`);
  if (a === 'codex' && r.cutBytes) {
    console.log(`  CUT: Codex reads only the first 32768 bytes of project instructions (project_doc_max_bytes) — ${k(r.cutBytes)} bytes never reach the model`);
    if (r.lostHeadings?.length) console.log(`       sections past the cut (${r.lostHeadings.length}): ${r.lostHeadings.slice(0, 6).join(' | ')}${r.lostHeadings.length > 6 ? ' | …' : ''}`);
  }
  for (const f of r.files.sort((x, y) => y.tokens - x.tokens)) console.log(`  ${String(k(f.tokens)).padStart(6)}  ${f.file}${f.importedFrom ? '   (@import from ' + f.importedFrom + ')' : ''}`);
  const sig = r.files.map((f) => f.file).sort().join('|');
  if (printedSets.has(sig)) { console.log(`  (same files as ${printedSets.get(sig).toUpperCase()} above — same cut candidates)`); continue; }
  printedSets.set(sig, a);
  const cut = [];
  if (r.duplicateTokens) cut.push(`  dup     ~${k(r.duplicateTokens)}  same paragraph in ${r.duplicates.length >= 8 ? '8+' : r.duplicates.length} place(s): e.g. "${r.duplicates[0].sample}…" (${r.duplicates[0].files.join(', ')})`);
  for (const x of r.findings.filter((f) => f.type !== 'verbatim').sort((p, q) => q.tokens - p.tokens).slice(0, 12)) cut.push(`  ${x.type.padEnd(12).slice(0, 12)} ~${k(x.tokens)}  ${x.file}:${x.line} "${x.title}" — ${x.note}`);
  for (const x of r.findings.filter((f) => f.type === 'verbatim')) cut.push(`  KEEP    ${x.file}: ${x.note}`);
  if (cut.length) { console.log(' cut candidates (you decide; the script only points):'); cut.forEach((c) => console.log(c)); }
  console.log(`  -> movable without deleting a rule or a quote: ~${k(r.movableTokens)} of ${k(r.tokensPerTurn)} tokens/turn (repeats + dated logs + long code blocks; no double counting)`);
  console.log(`     over 100 turns that is ~${k(r.movableTokens * 100)} tokens re-sent (cache reads while the prompt cache is warm; the context window carries it every turn either way)`);
}
if (report.onDemand.length) {
  console.log(`\non demand (not counted above): ${report.onDemand.length} file(s), ~${k(report.onDemand.reduce((s, o) => s + o.tokens, 0))} tokens`);
  report.onDemand.slice(0, 6).forEach((o) => console.log(`  ${String(k(o.tokens)).padStart(6)}  ${o.file} — ${o.why}`));
}
