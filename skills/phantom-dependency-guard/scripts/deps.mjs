#!/usr/bin/env node
// phantom-dependency-guard — checks every dependency your change ADDS (npm / PyPI) before anyone installs it:
// does it exist, is it a near-copy of a famous name, is it brand new / unknown, does it run code on install.
// Zero dependencies. Node >= 18 (global fetch). MIT, Rulestamp.
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';

const HELP = `usage: node deps.mjs [--base <ref>] [--all] [--names npm:a npm:b pypi:c ...] [--offline] [--json]
  default    dependencies added in the working tree vs HEAD (package.json, requirements*.txt, pyproject.toml)
  --base REF dependencies added since REF
  --all      every dependency in the manifests, not only new ones
  --names    check names directly before you install (prefix npm: or pypi:)
  --offline  name checks only (no registry calls)
exit 0 = nothing HIGH · 1 = HIGH found · 2 = usage error`;
const a = process.argv.slice(2), o = { names: [] };
for (let i = 0; i < a.length; i++) {
  const x = a[i];
  if (x === '-h' || x === '--help') { console.log(HELP); process.exit(0); }
  else if (x === '--base') o.base = a[++i]; else if (x === '--all') o.all = true; else if (x === '--offline') o.offline = true;
  else if (x === '--json') o.json = true;
  else if (x === '--names') { while (a[i + 1] && !a[i + 1].startsWith('--')) o.names.push(a[++i]); }
  else { console.error('unknown argument ' + x + '\n' + HELP); process.exit(2); }
}

// widely used names (the targets typosquats imitate)
const TOP = {
  npm: 'react react-dom next vue nuxt svelte angular @angular/core express koa fastify hono axios node-fetch got request lodash underscore ramda moment dayjs date-fns luxon chalk commander yargs inquirer ora debug dotenv cross-env uuid nanoid classnames clsx zod yup joi ajv typescript ts-node tsx esbuild vite webpack rollup parcel babel-loader @babel/core eslint prettier jest vitest mocha chai sinon cypress playwright puppeteer jsdom cheerio socket.io ws redis ioredis mongoose mongodb pg mysql mysql2 sqlite3 better-sqlite3 prisma @prisma/client sequelize typeorm drizzle-orm knex stripe openai @anthropic-ai/sdk langchain @langchain/core firebase firebase-admin @supabase/supabase-js aws-sdk @aws-sdk/client-s3 googleapis jsonwebtoken bcrypt bcryptjs passport cookie-parser body-parser cors helmet morgan multer sharp jimp nodemailer winston pino bunyan rxjs immer zustand redux @reduxjs/toolkit react-redux mobx swr @tanstack/react-query react-router react-router-dom tailwindcss postcss autoprefixer sass styled-components @emotion/react framer-motion three d3 chart.js recharts marked markdown-it highlight.js prismjs yaml js-yaml xml2js fast-xml-parser csv-parse papaparse xlsx pdfkit pdf-lib glob fast-glob minimist semver rimraf mkdirp fs-extra chokidar execa shelljs colors node-cron bull bullmq graphql apollo-server @apollo/client electron react-native expo tslib core-js regenerator-runtime web-vitals',
  pypi: 'requests urllib3 httpx aiohttp numpy pandas scipy matplotlib seaborn plotly scikit-learn torch tensorflow keras transformers datasets tokenizers openai anthropic langchain langchain-core llama-index tiktoken pydantic fastapi flask django starlette uvicorn gunicorn celery redis sqlalchemy psycopg2 psycopg2-binary psycopg pymysql pymongo boto3 botocore awscli google-cloud-storage azure-storage-blob pyyaml toml tomli python-dotenv click typer rich tqdm colorama loguru pytest pytest-cov coverage tox nox black ruff flake8 pylint mypy isort pre-commit setuptools wheel pip poetry hatchling jinja2 markupsafe beautifulsoup4 lxml html5lib selenium playwright scrapy pillow opencv-python imageio cryptography pyjwt bcrypt passlib paramiko fabric python-dateutil pytz arrow pendulum six attrs dataclasses-json marshmallow jsonschema orjson ujson simplejson msgpack protobuf grpcio websockets stripe twilio sendgrid slack-sdk discord.py tweepy openpyxl xlrd xlsxwriter reportlab pypdf pypdf2 pdfminer.six docx python-docx sympy networkx statsmodels xgboost lightgbm catboost streamlit gradio dash jupyter notebook ipython ipykernel',
};
const topSet = { npm: new Set(TOP.npm.split(/\s+/)), pypi: new Set(TOP.pypi.split(/\s+/)) };
const pyNorm = n => n.toLowerCase().replace(/[-_.]+/g, '-');

function lev(s, t) { // edit distance with a cap
  if (Math.abs(s.length - t.length) > 2) return 9;
  const d = Array.from({ length: s.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= t.length; j++) d[0][j] = j;
  for (let i = 1; i <= s.length; i++) for (let j = 1; j <= t.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (s[i - 1] === t[j - 1] ? 0 : 1),
      i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1] ? d[i - 2][j - 2] + 1 : 99);
  return d[s.length][t.length];
}
function lookalike(eco, name) {
  const n = eco === 'pypi' ? pyNorm(name) : name.toLowerCase();
  const set = topSet[eco];
  if (set.has(n) || (eco === 'pypi' && [...set].some(t => pyNorm(t) === n))) return null;
  if (n.startsWith('@types/')) return null;
  const scoped = n.startsWith('@'), bare = n.replace(/^@[^/]+\//, '');
  const strip = s => s.replace(/[-_.]?(js|py|python|node|lib|sdk|api|official|dev|pkg|cli|core|plus|pro|v2|2|3)$/, '').replace(/^(node|py|python|js)[-_.]?/, '');
  for (const t of set) {
    if (t.startsWith('@')) { if (scoped && n !== t && lev(n, t) <= 2) return `1-2 letters away from "${t}"`; continue; }
    if (scoped) { if (bare === t) return `same name as "${t}" under a different scope`; continue; }
    if (t.length >= 4 && lev(n, t) <= (t.length >= 8 ? 2 : 1)) return `1-2 letters away from "${t}"`;
    if (t.length >= 4 && strip(n) === t && n !== t) return `"${t}" with an extra prefix/suffix`;
  }
  return null;
}

// ---------- collect names ----------
const git = args => { try { return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; } };
function parseManifest(path, text) {
  const out = [];
  if (!text) return out;
  if (/package\.json$/.test(path)) {
    try { const j = JSON.parse(text); for (const k of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) for (const [n, v] of Object.entries(j[k] || {})) { const al = String(v).match(/^npm:(@?[^@]+)/); if (al) out.push(['npm', al[1]]); else if (!/^(file|link|workspace|git|git\+[a-z]+|github|https?|portal):|^[\w-]+\/[\w.-]+(#.*)?$/.test(String(v))) out.push(['npm', n, String(v)]); } } catch {}
  } else if (/requirements[^/]*\.(txt|in)$/.test(path)) {
    for (const l of text.split('\n')) { const m = l.replace(/#.*/, '').trim().match(/^([A-Za-z0-9][A-Za-z0-9._-]*)/); if (m && !l.trim().startsWith('-')) out.push(['pypi', m[1]]); }
  } else if (/pyproject\.toml$/.test(path)) {
    const take = block => { for (const m of block.matchAll(/["']([A-Za-z0-9][A-Za-z0-9._-]*)\s*(\[[^\]]*\])?\s*([<>=!~;@ ][^"']*)?["']/g)) out.push(['pypi', m[1]]); };
    // dependencies = [ ... ] (project), and every array inside [project.optional-dependencies] / [dependency-groups]
    for (const m of text.matchAll(/^\s*dependencies\s*=\s*\[([\s\S]*?)\]/gm)) take(m[1]);
    for (const sec of text.matchAll(/^\[(project\.optional-dependencies|dependency-groups)\]\s*\n([\s\S]*?)(?=^\[|(?![\s\S]))/gm)) for (const m of sec[2].matchAll(/=\s*\[([\s\S]*?)\]/g)) take(m[1]);
    for (const sec of text.matchAll(/^\[tool\.poetry\.(?:group\.[\w-]+\.)?(?:dev-)?dependencies\]\s*\n([\s\S]*?)(?=^\[|(?![\s\S]))/gm)) for (const m of sec[1].matchAll(/^([A-Za-z0-9][A-Za-z0-9._-]*)\s*=/gm)) if (m[1] !== 'python') out.push(['pypi', m[1]]);
  }
  return out;
}
const MANIFEST = /(^|\/)(package\.json|requirements[^/]*\.(txt|in)|pyproject\.toml)$/;
let wanted = [];
if (o.names.length) wanted = o.names.map(s => { const [eco, ...rest] = s.split(':'); return rest.length ? [eco === 'pip' ? 'pypi' : eco, rest.join(':')] : ['npm', s]; });
else {
  const tracked = (git(['ls-files']) || '').split('\n').filter(f => MANIFEST.test(f) && !/node_modules\//.test(f));
  const untracked = (git(['ls-files', '--others', '--exclude-standard']) || '').split('\n').filter(f => MANIFEST.test(f) && !/node_modules\//.test(f));
  if (!tracked.length && !untracked.length && !existsSync('package.json')) { console.error('no package.json / requirements*.txt / pyproject.toml found (or not a git repo) — use --names'); process.exit(2); }
  for (const f of [...new Set([...tracked, ...untracked])]) {
    const now = existsSync(f) ? parseManifest(f, readFileSync(f, 'utf8')) : [];
    const old = o.all ? [] : parseManifest(f, git(['show', `${o.base || 'HEAD'}:${f}`]));
    const oldSet = new Set(old.map(([e, n]) => e + ':' + n.toLowerCase()));
    for (const d of now) if (!oldSet.has(d[0] + ':' + d[1].toLowerCase())) wanted.push([d[0], d[1], f, d[2] || '']);
  }
}
const seen = new Set(); wanted = wanted.filter(([e, n]) => { const k = e + ':' + n.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });

// ---------- registry checks ----------
async function getJSON(url, accept) {
  for (let t = 0; t < 4; t++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': 'rulestamp-phantom-dependency-guard/1.0', accept: accept || 'application/json' }, signal: AbortSignal.timeout(15000) });
      if (r.status === 404) return { status: 404 };
      if (!r.ok) { if (t >= 3) return { status: r.status }; await new Promise(z => setTimeout(z, 1500 * (t + 1))); continue; }
      return { status: 200, body: await r.json() };
    } catch (e) { if (t >= 3) return { status: 0, error: e.message }; }
  }
}
const DAY = 864e5;
async function check([eco, name, file, ver]) {
  const f = { eco, name, file, flags: [] };
  const look = lookalike(eco, name);
  if (look) f.flags.push(['HIGH', 'P2-lookalike', look]);
  if (o.offline) return f;
  if (eco === 'npm') {
    const enc = name.startsWith('@') ? '@' + encodeURIComponent(name.slice(1)) : encodeURIComponent(name);
    const latest = await getJSON(`https://registry.npmjs.org/${enc}/latest`);
    if (latest.status === 404 && /^catalog:/.test(ver || '')) { f.flags.unshift(['MED', 'P1-not-found-catalog', `not on npm under this name; version is "${ver}" — open pnpm-workspace.yaml and check the catalog maps it to a real package (npm:<real-name>@...)`]); return f; }
    if (latest.status === 404) { f.flags.unshift(['HIGH', 'P1-not-found', 'not on npm — a made-up or mistyped name. Anyone can register it later and you would install their code.']); return f; }
    if (latest.status !== 200) { f.flags.push(['MED', 'P0-unchecked', `registry answered ${latest.status || latest.error}`]); return f; }
    const L = latest.body;
    if (/-security$/.test(L.version || '') || /security holding package/i.test(L.description || '')) { f.flags.unshift(['HIGH', 'P1-pulled-malware', `npm replaced it with a security placeholder (${L.version}) — it was malicious`]); return f; }
    const scripts = L.scripts || {};
    const hooks = ['preinstall', 'install', 'postinstall'].filter(k => scripts[k]);
    if (hooks.length) f.flags.push(['MED', 'P4-install-script', `runs code on install (${hooks.join(', ')}: ${String(scripts[hooks[0]]).slice(0, 60)})`]);
    if (L.deprecated) f.flags.push(['LOW', 'P5-deprecated', String(L.deprecated).slice(0, 80)]);
    const dl = await getJSON(`https://api.npmjs.org/downloads/point/last-week/${enc}`);
    f.weekly = dl.status === 200 ? dl.body.downloads : null;
    if (f.weekly === null || f.weekly < 50000) { // popular packages have huge docs and are not the risk here
      const full = await getJSON(`https://registry.npmjs.org/${enc}`);
      const created = full.status === 200 && full.body.time && full.body.time.created ? Date.parse(full.body.time.created) : null;
      f.ageDays = created ? Math.round((Date.now() - created) / DAY) : null;
      const versions = full.status === 200 ? Object.keys(full.body.versions || {}).length : null;
      if (f.ageDays !== null && f.ageDays < 30) f.flags.push(['MED', 'P3-brand-new', `first published ${f.ageDays} day(s) ago, ${versions} version(s)${f.weekly !== null ? `, ${f.weekly} downloads last week` : ''}`]);
      else if (f.weekly !== null && f.weekly < 1000) f.flags.push(['MED', 'P3-little-used', `${f.weekly} downloads last week${f.ageDays !== null ? `, ${f.ageDays} days old` : ''} — read its code before you trust it`]);
    }
    if (false) {
      const full = await getJSON(`https://registry.npmjs.org/${enc}`);
      const created = full.status === 200 && full.body.time && full.body.time.created ? Date.parse(full.body.time.created) : null;
      f.ageDays = created ? Math.round((Date.now() - created) / DAY) : null;
      const versions = full.status === 200 ? Object.keys(full.body.versions || {}).length : null;
      if (f.ageDays !== null && f.ageDays < 30) f.flags.push(['MED', 'P3-brand-new', `first published ${f.ageDays} day(s) ago, ${versions} version(s)${f.weekly !== null ? `, ${f.weekly} downloads last week` : ''}`]);
      else f.flags.push(['MED', 'P3-little-used', `${f.weekly} downloads last week${f.ageDays !== null ? `, ${f.ageDays} days old` : ''} — read its code before you trust it`]);
    }
  } else {
    const r = await getJSON(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`);
    if (r.status === 404) { f.flags.unshift(['HIGH', 'P1-not-found', 'not on PyPI — a made-up or mistyped name. Anyone can register it later and you would install their code.']); return f; }
    if (r.status !== 200) { f.flags.push(['MED', 'P0-unchecked', `registry answered ${r.status || r.error}`]); return f; }
    const rel = r.body.releases || {};
    const times = Object.values(rel).flat().map(x => Date.parse(x.upload_time_iso_8601 || x.upload_time)).filter(Number.isFinite);
    const first = times.length ? Math.min(...times) : null;
    f.ageDays = first ? Math.round((Date.now() - first) / DAY) : null;
    const nrel = Object.keys(rel).filter(k => rel[k].length).length;
    if (r.body.info?.yanked) f.flags.push(['LOW', 'P5-yanked', 'latest release yanked']);
    if (f.ageDays !== null && f.ageDays < 30) f.flags.push(['MED', 'P3-brand-new', `first upload ${f.ageDays} day(s) ago, ${nrel} release(s)`]);
    else if (nrel <= 1 && !topSet.pypi.has(pyNorm(name))) f.flags.push(['LOW', 'P3-single-release', `only ${nrel} release(s)${f.ageDays !== null ? `, ${f.ageDays} days old` : ''}`]);
    const home = r.body.info?.project_urls || {};
    if (!r.body.info?.home_page && !Object.keys(home).length) f.flags.push(['LOW', 'P6-no-source-link', 'no homepage or source link on PyPI']);
  }
  return f;
}
// a look-alike name is only HIGH when the package is also missing, pulled, brand new or barely used;
// an established package that happens to look similar is reported LOW
function settle(f) {
  const i = f.flags.findIndex(x => x[1] === 'P2-lookalike'); if (i < 0 || o.offline) return f;
  const risky = f.flags.some(x => /^P1|^P3-(brand-new|little-used|single)/.test(x[1]));
  if (!risky) f.flags[i] = ['LOW', 'P2-lookalike-established', f.flags[i][2] + ' — but it is an established package of its own; make sure it is the one you meant'];
  return f;
}
const results = [];
for (let i = 0; i < wanted.length; i += 4) results.push(...(await Promise.all(wanted.slice(i, i + 4).map(check))).map(settle));
const rows = results.flatMap(r => r.flags.map(([sev, id, msg]) => ({ sev, id, eco: r.eco, name: r.name, file: r.file || '', msg })));
const ord = { HIGH: 0, MED: 1, LOW: 2 }; rows.sort((x, y) => ord[x.sev] - ord[y.sev]);
const high = rows.filter(r => r.sev === 'HIGH').length;
if (o.json) console.log(JSON.stringify({ checked: results.length, high, results }, null, 1));
else {
  for (const r of rows) console.log(`${r.sev.padEnd(4)} ${r.id}  ${r.eco}:${r.name}${r.file ? '  (' + r.file + ')' : ''}  ${r.msg}`);
  console.log(`phantom-dependency-guard: ${results.length} new dependenc${results.length === 1 ? 'y' : 'ies'} checked${o.offline ? ' (offline: names only)' : ''} · ${high} HIGH ${rows.filter(r => r.sev === 'MED').length} MED ${rows.filter(r => r.sev === 'LOW').length} LOW`);
}
process.exit(high ? 1 : 0);
