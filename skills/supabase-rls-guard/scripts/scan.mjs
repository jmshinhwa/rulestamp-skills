#!/usr/bin/env node
// supabase-rls-guard · scan.mjs — zero dependencies, Node >= 18. MIT, Rulestamp.
// Reads SQL migrations + app code and points at what the anon/public key can reach that it should not.
import fs from 'node:fs';
import path from 'node:path';

const HELP = `usage: node scan.mjs [repo-dir=.] [--json] [--sql-only]
Reads every .sql file (migrations replayed in file-name order) and JS/TS/Svelte/Vue/Dart/env files for key leaks.
Exit 0 = no HIGH finding · 1 = HIGH finding(s) · 2 = usage error.`;
const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) { console.log(HELP); process.exit(0); }
const asJson = args.includes('--json');
const sqlOnly = args.includes('--sql-only');
const root = path.resolve(args.find(a => !a.startsWith('--')) || '.');
if (!fs.existsSync(root)) { console.error('no such dir: ' + root); process.exit(2); }

const SKIP_DIR = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'out', '.svelte-kit', '.nuxt', 'vendor', '.venv', 'coverage', '.turbo', '.vercel']);
const CODE_EXT = new Set(['.js', '.ts', '.jsx', '.tsx', '.mjs', '.cjs', '.svelte', '.vue', '.astro', '.dart']);
function* walk(dir) {
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIR.has(e.name)) yield* walk(p); } else yield p;
  }
}
const findings = [];
const rel = f => path.relative(root, f) || path.basename(f);
const add = (sev, id, file, line, msg) => findings.push({ sev, id, file: rel(file), line, msg });
const lineOf = (t, i) => { let n = 1; for (let k = 0; k < i && k < t.length; k++) if (t.charCodeAt(k) === 10) n++; return n; };
const mask = s => s.slice(0, 6) + '****';

// split SQL into statements: respects 'strings', "idents", $tag$ bodies $tag$, -- and /* */ comments
function statements(text) {
  const out = []; let start = 0, i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i], d = text[i + 1];
    if (c === '-' && d === '-') { const j = text.indexOf('\n', i); i = j < 0 ? n : j + 1; continue; }
    if (c === '/' && d === '*') { const j = text.indexOf('*/', i + 2); i = j < 0 ? n : j + 2; continue; }
    if (c === "'") { i++; while (i < n && !(text[i] === "'" && text[i + 1] !== "'")) i += text[i] === "'" ? 2 : 1; i++; continue; }
    if (c === '"') { const j = text.indexOf('"', i + 1); i = j < 0 ? n : j + 1; continue; }
    if (c === '$') { const m = /^\$[A-Za-z_]*\$/.exec(text.slice(i, i + 40)); if (m) { const j = text.indexOf(m[0], i + m[0].length); i = j < 0 ? n : j + m[0].length; continue; } }
    if (c === ';') { out.push({ sql: text.slice(start, i), at: start }); start = i + 1; }
    i++;
  }
  if (text.slice(start).trim()) out.push({ sql: text.slice(start), at: start });
  return out;
}
const stripComments = s => s.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');
const ID = String.raw`(?:"[^"]+"|[A-Za-z_][\w$]*)`;
const QNAME = String.raw`(${ID})(?:\s*\.\s*(${ID}))?`;
const unq = s => (s || '').replace(/"/g, '').toLowerCase();
function qn(a, b) { return b ? { schema: unq(a), name: unq(b) } : { schema: 'public', name: unq(a) }; }

const sqlFiles = [], codeFiles = [];
for (const f of walk(root)) {
  const ext = path.extname(f);
  if (ext === '.sql') {
    const r = path.relative(root, f);
    if (/sqlite/i.test(r)) continue;                                                     // not Postgres
    if (/(^|[\/\\])migrations[\/\\].+[\/\\]/.test(r)) continue;                         // Supabase CLI applies only top-level migration files
    if (/(^|[\/\\])(tests?|__tests__|ci|seeds?|fixtures?|examples?|experiments?|scripts|drafts?)[\/\\]|(^|[\/\\])seed\.sql$|fixture/i.test(r)) continue;
    sqlFiles.push(f);
  }
  else if (!sqlOnly && (CODE_EXT.has(ext) || /(^|[\/\\])\.env(\.[\w.-]+)?$/.test(f))) codeFiles.push(f);
}
// migrations replay in name order (timestamps); other .sql after them
sqlFiles.sort((a, b) => { const ma = /migrations/.test(a), mb = /migrations/.test(b); return ma !== mb ? (ma ? -1 : 1) : path.basename(a).localeCompare(path.basename(b)); });

// schemas the Data API exposes: [api] schemas in supabase/config.toml, default public
let exposed = new Set(['public']);
for (const c of [path.join(root, 'supabase', 'config.toml'), path.join(root, 'config.toml')]) {
  try { const m = fs.readFileSync(c, 'utf8').match(/^\s*schemas\s*=\s*\[([^\]]*)\]/m); if (m) { exposed = new Set([...m[1].matchAll(/"([^"]+)"/g)].map(x => x[1].toLowerCase())); exposed.delete('graphql_public'); break; } } catch {}
}
const tables = new Map();   // key schema.name -> {file,line, rls:false, revoked:false, dropped:false}
const views = new Map();
const functions = new Map(); // schema.name -> last definition    // key -> {file,line, invoker:bool, materialized}
const policies = new Map();   // key table|name -> policy (later definitions replace earlier ones)
for (const f of sqlFiles) {
  let t; try { t = fs.readFileSync(f, 'utf8'); } catch { continue; }
  if (t.length > 5_000_000) continue;
  for (const st of statements(t)) {
    const s = stripComments(st.sql).replace(/\s+/g, ' ').trim();
    if (!s) continue;
    // first line of real SQL (skip blank lines and leading comments)
    let off = 0; for (const ln of st.sql.split('\n')) { if (ln.trim() && !/^\s*--/.test(ln)) { off += ln.length - ln.trimStart().length; break; } off += ln.length + 1; }
    const line = lineOf(t, st.at + Math.min(off, st.sql.length));
    let m;
    if ((m = s.match(new RegExp(String.raw`^create\s+(?:(?:global\s+|local\s+)?(?:temp|temporary|unlogged)\s+)?table\s+(?:if\s+not\s+exists\s+)?${QNAME}`, 'i')))) {
      if (/^create\s+(?:global\s+|local\s+)?(?:temp|temporary)\b/i.test(s)) continue;
      const q = qn(m[1], m[2]); const k = q.schema + '.' + q.name;
      if (exposed.has(q.schema)) tables.set(k, { file: f, line, rls: false, revoked: false, dropped: false, partitionOf: /\bpartition\s+of\b/i.test(s) });
      continue;
    }
    if ((m = s.match(new RegExp(String.raw`^alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${QNAME}\s+(?:enable|force)\s+row\s+level\s+security`, 'i')))) {
      const q = qn(m[1], m[2]); const x = tables.get(q.schema + '.' + q.name); if (x) x.rls = true; continue;
    }
    if ((m = s.match(new RegExp(String.raw`^alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${QNAME}\s+disable\s+row\s+level\s+security`, 'i')))) {
      const q = qn(m[1], m[2]); const x = tables.get(q.schema + '.' + q.name); if (x) { x.rls = false; x.disabledAt = { file: f, line }; } continue;
    }
    if ((m = s.match(new RegExp(String.raw`^drop\s+table\s+(?:if\s+exists\s+)?${QNAME}`, 'i')))) {
      const q = qn(m[1], m[2]); tables.delete(q.schema + '.' + q.name); continue;
    }
    if ((m = s.match(new RegExp(String.raw`^alter\s+table\s+(?:if\s+exists\s+)?${QNAME}\s+rename\s+to\s+(${ID})`, 'i')))) {
      const q = qn(m[1], m[2]); const x = tables.get(q.schema + '.' + q.name); if (x) { tables.delete(q.schema + '.' + q.name); tables.set(q.schema + '.' + unq(m[3]), x); } continue;
    }
    if ((m = s.match(new RegExp(String.raw`^revoke\s+(?:all|select|insert|update|delete)[\w\s,]*\s+on\s+(?:table\s+)?${QNAME}\s+from\s+([\w\s,]+)`, 'i')))) {
      const q = qn(m[1], m[2]); const x = tables.get(q.schema + '.' + q.name);
      if (x && /\banon\b/i.test(m[3]) && /\bauthenticated\b/i.test(m[3])) x.revoked = true; continue;
    }
    if ((m = s.match(new RegExp(String.raw`^create\s+(?:or\s+replace\s+)?(materialized\s+)?view\s+(?:if\s+not\s+exists\s+)?${QNAME}`, 'i')))) {
      const q = qn(m[2], m[3]);
      if (exposed.has(q.schema)) views.set(q.schema + '.' + q.name, { file: f, line, materialized: !!m[1], invoker: /security_invoker\s*=?\s*(?:true|on|1|'true'|'on')/i.test(s.slice(0, 300)) });
      continue;
    }
    if ((m = s.match(new RegExp(String.raw`^alter\s+view\s+(?:if\s+exists\s+)?${QNAME}\s+set\s*\(\s*security_invoker\s*=?\s*(?:true|on|1)`, 'i')))) {
      const q = qn(m[1], m[2]); const v = views.get(q.schema + '.' + q.name); if (v) v.invoker = true; continue;
    }
    if ((m = s.match(new RegExp(String.raw`^drop\s+(?:materialized\s+)?view\s+(?:if\s+exists\s+)?${QNAME}`, 'i')))) { const q = qn(m[1], m[2]); views.delete(q.schema + '.' + q.name); continue; }
    if ((m = s.match(new RegExp(String.raw`^revoke\s+[\w\s,]+\s+on\s+(?:table\s+)?${QNAME}\s+from\s+([\w\s,]+)`, 'i')))) { /* views revoked */
      const q = qn(m[1], m[2]); const v = views.get(q.schema + '.' + q.name); if (v && /\banon\b/i.test(m[3])) v.revoked = true; continue;
    }
    if ((m = s.match(new RegExp(String.raw`^create\s+policy\s+(${ID}|'[^']*')\s+on\s+${QNAME}(.*)$`, 'i')))) {
      const q = qn(m[2], m[3]); const rest = m[4];
      const cmd = (rest.match(/\bfor\s+(all|select|insert|update|delete)\b/i) || [, 'all'])[1].toLowerCase();
      const roles = (rest.match(/\bto\s+([\w\s,"]+?)(?=\s+using\b|\s+with\s+check\b|$)/i) || [, 'public'])[1].toLowerCase().replace(/"/g, '');
      const using = (rest.match(/\busing\s*\(\s*(.*?)\s*\)\s*(?:with\s+check|$)/i) || [, ''])[1];
      const check = (rest.match(/\bwith\s+check\s*\(\s*(.*)\s*\)\s*$/i) || [, ''])[1];
      const restrictive = /\bas\s+restrictive\b/i.test(rest);
      policies.set(`${q.schema}.${q.name}|${unq(m[1])}`, { file: f, line, name: m[1], table: q, cmd, roles, using, check, restrictive, raw: s });
      continue;
    }
    if ((m = s.match(new RegExp(String.raw`^drop\s+policy\s+(?:if\s+exists\s+)?(${ID}|'[^']*')\s+on\s+${QNAME}`, 'i')))) {
      const q = qn(m[2], m[3]); policies.delete(`${q.schema}.${q.name}|${unq(m[1])}`); continue;
    }
    // dynamic SQL: DO $$ ... execute format('alter table public.%I enable row level security', t) over a list or over pg_tables
    if (/execute\s+format\s*\(\s*'[^']*enable\s+row\s+level\s+security/i.test(s)) {
      if (/pg_tables|information_schema\.tables|pg_class/i.test(s)) { for (const x of tables.values()) x.rls = true; }
      for (const nm of s.matchAll(/'([a-z_][a-z0-9_]*)'/gi)) for (const sc of exposed) { const x = tables.get(sc + '.' + nm[1].toLowerCase()); if (x) x.rls = true; }
      continue;
    }
    if ((m = s.match(/^create\s+(?:or\s+replace\s+)?function\s+([\w."]+)\s*\(/i))) {
      const fname = unq(m[1]); // last definition wins
      functions.set(fname.includes('.') ? fname : 'public.' + fname, { file: f, line, label: m[1], definer: /\bsecurity\s+definer\b/i.test(s), path: /\bset\s+search_path\b/i.test(s) });
      continue;
    }
    if ((m = s.match(/^alter\s+function\s+([\w."]+)\s*(?:\([^)]*\))?\s*(set\s+search_path|security\s+invoker)/i))) {
      const fname = unq(m[1]); const x = functions.get(fname.includes('.') ? fname : 'public.' + fname);
      if (x) { if (/search_path/i.test(m[2])) x.path = true; else x.definer = false; }
      continue;
    }
    if ((m = s.match(/^drop\s+function\s+(?:if\s+exists\s+)?([\w."]+)/i))) { const fname = unq(m[1]); functions.delete(fname.includes('.') ? fname : 'public.' + fname); continue; }
  }
}

for (const [k, x] of tables) {
  if (x.rls || x.revoked || x.partitionOf) continue;
  const hasPolicy = [...policies.values()].some(p => `${p.table.schema}.${p.table.name}` === k);
  add('HIGH', 'SR1-table-without-rls', x.disabledAt ? x.disabledAt.file : x.file, x.disabledAt ? x.disabledAt.line : x.line,
    `${k} has no ENABLE ROW LEVEL SECURITY${x.disabledAt ? ' (it is disabled again here)' : ''}${hasPolicy ? ' — its policies do nothing until RLS is on' : ''}; with Supabase's default grants the anon key can read and write it through the API`);
}
for (const [k, x] of functions) if (x.definer && !x.path)
  add('MED', 'SR5-definer-no-search-path', x.file, x.line, `SECURITY DEFINER function ${x.label} without SET search_path — it runs with its owner's rights and resolves names through the caller's search_path; pin it (SET search_path = '')`);
for (const [k, v] of views) {
  if (v.invoker || v.revoked) continue;
  add('MED', v.materialized ? 'SR4-materialized-view-public' : 'SR4-view-no-security-invoker', v.file, v.line,
    v.materialized ? `materialized view ${k} in public — RLS never applies to it; revoke from anon/authenticated or move it out of the exposed schema`
                   : `view ${k} runs as its owner (no security_invoker = true) — it bypasses the RLS of the tables it reads`);
}
const TRUEISH = /^\(*\s*true\s*\)*$/i;
for (const p of policies.values()) {
  const k = `${p.table.schema}.${p.table.name}`;
  if (p.restrictive || /^\s*service_role\s*$/.test(p.roles)) continue;
  const anyone = /\b(anon|public|authenticated)\b/.test(p.roles);
  if (!anyone) continue;
  const wide = TRUEISH.test(p.using.trim()) || TRUEISH.test(p.check.trim()) || (p.cmd === 'insert' && !p.check && !p.using);
  const meantService = /service|backend|server|system|admin/i.test(p.name) && /^\s*public\s*$/.test(p.roles);
  const onlyAuth = !/\b(anon|public)\b/.test(p.roles);   // authenticated-only (true) is a tenancy choice: fine for one team with sign-up closed
  if (wide && p.cmd !== 'select') add(onlyAuth ? 'MED' : 'HIGH', onlyAuth ? 'SR2-policy-true-write-auth' : 'SR2-policy-true-write', p.file, p.line, meantService
      ? `policy ${p.name} has no TO clause, so it applies to every role (anon included), not just the service role — the service role bypasses RLS anyway; add TO service_role or drop it`
      : `policy ${p.name} lets ${p.roles.trim()} ${p.cmd.toUpperCase()} on ${k} with (true) — any ${/anon|public/.test(p.roles) ? 'visitor' : 'signed-in user'} can change any row`);
  else if (wide && p.cmd === 'select' && /\b(anon|public)\b/.test(p.roles)) add(/user|profile|account|customer|order|message|conversation|payment|invoice|email|contact|lead|session|token|key/i.test(p.table.name) ? 'MED' : 'LOW', 'SR2-policy-public-read', p.file, p.line, `policy ${p.name}: anyone can read every row of ${k} — fine for public catalogs, not for user data`);
  const uidBare = /(?<!select\s{0,3})auth\.(uid|jwt|role)\s*\(\s*\)/i;
  const both = p.using + ' ' + p.check;
  if (uidBare.test(both.replace(/\(\s*select\s+auth\.(uid|jwt|role)\s*\(\s*\)\s*\)/gi, ''))) add('LOW', 'SR6-auth-uid-per-row', p.file, p.line, `policy ${p.name} calls auth.${(both.match(uidBare) || [, 'uid'])[1]}() per row — wrap it as (select auth.uid()) so Postgres evaluates it once`);
}

// key leaks in app code / env files
if (!sqlOnly) {
  const PUB = /\b(NEXT_PUBLIC_|VITE_|EXPO_PUBLIC_|REACT_APP_|PUBLIC_|NUXT_PUBLIC_|GATSBY_)[A-Z0-9_]*SERVICE[_]?ROLE[A-Z0-9_]*/;
  for (const f of codeFiles) {
    let t; try { t = fs.readFileSync(f, 'utf8'); } catch { continue; }
    if (t.length > 3_000_000) continue;
    const r = rel(f);
    const isExample = /example|sample|template/i.test(r);
    const isTest = /(^|[\/\\])(tests?|__tests__|e2e|spec|fixtures?|mocks?)[\/\\]|\.(test|spec)\.[a-z]+$/i.test(r);
    let m;
    if ((m = t.match(PUB))) add(isExample ? 'MED' : 'HIGH', 'SR3-service-role-public-env', f, lineOf(t, m.index), `${m[0]} — the ${m[1]} prefix ships this value to the browser; the service_role key bypasses all RLS`);
    if (/^\s*['"]use client['"]/.test(t) && (m = t.match(/SUPABASE_SERVICE_ROLE(?:_KEY)?|SERVICE_ROLE_KEY|sb_secret_/))) add('HIGH', 'SR3-service-role-in-client', f, lineOf(t, m.index), `service-role key referenced in a 'use client' file — anything in it can end up in the browser bundle`);
    for (const j of t.matchAll(/eyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}/g)) {
      let payload = ''; try { payload = Buffer.from(j[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); } catch {}
      if (/"role"\s*:\s*"service_role"/.test(payload)) add(isTest || /"iss"\s*:\s*"supabase-demo"/.test(payload) ? 'LOW' : /supabase[\/\\]|localhost|127\.0\.0\.1|54321/.test(r + t.slice(Math.max(0, j.index - 200), j.index)) ? 'MED' : 'HIGH', 'SR3-service-role-jwt-literal', f, lineOf(t, j.index), `service_role JWT literal ${mask(j[0])} in source — rotate it if it is a real project key (the local-dev default key is public and harmless)`);
    }
    for (const s of t.matchAll(/\bsb_secret_[A-Za-z0-9_-]{10,}/g)) add(isTest ? 'LOW' : 'HIGH', 'SR3-secret-key-literal', f, lineOf(t, s.index), `Supabase secret key literal ${mask(s[0])} in source — rotate it`);
  }
}

const order = { HIGH: 0, MED: 1, LOW: 2 };
findings.sort((a, b) => order[a.sev] - order[b.sev] || a.file.localeCompare(b.file) || a.line - b.line);
const cnt = s => findings.filter(x => x.sev === s).length;
const summary = { root, sqlFiles: sqlFiles.length, publicTables: tables.size, policies: policies.size, views: views.size, high: cnt('HIGH'), med: cnt('MED'), low: cnt('LOW') };
if (asJson) console.log(JSON.stringify({ summary, findings }, null, 1));
else {
  for (const x of findings) console.log(`${x.sev.padEnd(4)} ${x.id}  ${x.file}:${x.line}  ${x.msg}`);
  console.log(`supabase-rls-guard: ${sqlFiles.length} .sql file(s) · ${tables.size} public table(s) · ${policies.size} policies · ${views.size} public view(s) · HIGH ${summary.high} · MED ${summary.med} · LOW ${summary.low}`);
}
process.exitCode = summary.high ? 1 : 0;
