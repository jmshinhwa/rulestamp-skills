#!/usr/bin/env node
// live-reread — after a deploy/publish/post, read the result from the outside like a visitor and compare it with what you meant to ship.
// Zero dependencies. Node >= 18 (global fetch). MIT, Rulestamp.
const HELP = `usage: node reread.mjs <url> [<url>...] [--expect "text"]... [--absent "text"]... [--sitemap <url>] [--limit N] [--json]
  <url>          page(s) you just shipped
  --expect TEXT  text that must be on the live page (repeatable) — use a phrase from THIS change
  --absent TEXT  text that must NOT be there any more (old price, old claim, "lorem")
  --sitemap URL  read every URL in a sitemap (index or urlset) and report the ones a visitor or a search engine can't use
  --limit N      max URLs from a sitemap (default 500)
exit 0 = all good · 1 = something a visitor would see wrong · 2 = usage error`;
const a = process.argv.slice(2), o = { urls: [], expect: [], absent: [], limit: 500 };
for (let i = 0; i < a.length; i++) {
  const x = a[i];
  if (x === '-h' || x === '--help') { console.log(HELP); process.exit(0); }
  else if (x === '--expect') o.expect.push(a[++i]); else if (x === '--absent') o.absent.push(a[++i]);
  else if (x === '--sitemap') o.sitemap = a[++i]; else if (x === '--limit') o.limit = +a[++i];
  else if (x === '--json') o.json = true; else if (x.startsWith('--')) { console.error('unknown ' + x + '\n' + HELP); process.exit(2); }
  else o.urls.push(x);
}
if (!o.urls.length && !o.sitemap) { console.error(HELP); process.exit(2); }

// a real browser's headers: some CDNs answer scripts (python-urllib, empty UA) with 403 while visitors get 200
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
async function get(url) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { redirect: 'follow', headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'accept-language': 'en-US,en;q=0.9', 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(20000) });
    const body = await r.text();
    return { status: r.status, final: r.url, redirected: r.redirected, ms: Date.now() - t0, body, xrobots: r.headers.get('x-robots-tag') || '', ctype: r.headers.get('content-type') || '', age: r.headers.get('age'), cache: r.headers.get('cf-cache-status') || r.headers.get('x-cache') || '' };
  } catch (e) { return { status: 0, error: e.cause?.code || e.name || e.message, ms: Date.now() - t0, body: '' }; }
}
const strip = h => h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const SOFT404 = /\b(page not found|404 not found|this page (could not|can't|cannot) be found|no longer available|doesn't exist|does not exist|nothing (was )?found here)\b/i;

async function judge(url, deep) {
  const r = await get(url), p = [];
  const html = r.body || '', text = /html/i.test(r.ctype || 'html') ? strip(html) : html;
  if (r.status === 0) p.push(['HIGH', 'L1-unreachable', r.error]);
  else if (r.status >= 400) p.push(['HIGH', 'L1-status', `HTTP ${r.status} for a visitor`]);
  if (r.status >= 200 && r.status < 300) {
    if (r.redirected && new URL(r.final).pathname !== new URL(url).pathname) p.push(['MED', 'L2-redirected', `ends at ${r.final}`]);
    const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]?.trim() || '';
    if (SOFT404.test(title) || (SOFT404.test(text.slice(0, 600)) && text.length < 3000)) p.push(['HIGH', 'L3-soft-404', `answers 200 but says "${(text.match(SOFT404) || [''])[0]}"`]);
    const robots = (html.match(/<meta[^>]+name=["']robots["'][^>]*>/i) || [''])[0];
    if (/noindex/i.test(robots) || /noindex/i.test(r.xrobots)) p.push([deep ? 'MED' : 'LOW', 'L4-noindex', 'search engines are told not to index it' + (deep ? ' (listed in the sitemap anyway)' : '')]);
    const canon = (html.match(/<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/i) || html.match(/<link[^>]+href=["']([^"']+)["'][^>]*rel=["']canonical["']/i) || [])[1];
    if (canon) { try { const c = new URL(canon, r.final); const f = new URL(r.final); if (c.host !== f.host || c.pathname.replace(/\/$/, '') !== f.pathname.replace(/\/$/, '')) p.push(['MED', 'L5-canonical-elsewhere', `canonical points to ${c.href}`]); } catch {} }
    if (/html/i.test(r.ctype) && text.length < 200) p.push(['MED', 'L6-near-empty', `only ${text.length} characters of text without JavaScript — crawlers and link previews see an empty page`]);
    if (!title && /html/i.test(r.ctype)) p.push(['LOW', 'L7-no-title', 'no <title>']);
    for (const e of o.expect) if (!text.includes(e) && !html.includes(e)) p.push(['HIGH', 'L8-expected-missing', `"${e}" is not on the live page (old cache? wrong deploy? wrong URL?)`]);
    for (const e of o.absent) if (text.includes(e) || html.includes(e)) p.push(['HIGH', 'L9-old-still-live', `"${e}" is still on the live page`]);
  }
  return { url, status: r.status, final: r.final, ms: r.ms, cache: r.cache, age: r.age, title: ((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').trim().slice(0, 80), problems: p };
}
async function sitemapUrls(url, seen = new Set()) {
  if (seen.has(url) || seen.size > 50) return []; seen.add(url);
  const r = await get(url); if (r.status !== 200) { console.error(`sitemap ${url}: HTTP ${r.status || r.error}`); return []; }
  const locs = [...r.body.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m => m[1].replace(/&amp;/g, '&'));
  if (/<sitemapindex/i.test(r.body)) { const out = []; for (const s of locs) out.push(...await sitemapUrls(s, seen)); return out; }
  return locs;
}
const deep = !!o.sitemap;
let urls = [...o.urls];
if (o.sitemap) urls.push(...(await sitemapUrls(o.sitemap)).slice(0, o.limit));
urls = [...new Set(urls)];
const res = [];
for (let i = 0; i < urls.length; i += 6) res.push(...await Promise.all(urls.slice(i, i + 6).map(u => judge(u, deep))));
const ord = { HIGH: 0, MED: 1, LOW: 2 };
const rows = res.flatMap(r => r.problems.map(([sev, id, msg]) => ({ sev, id, url: r.url, msg }))).sort((x, y) => ord[x.sev] - ord[y.sev]);
const high = rows.filter(r => r.sev === 'HIGH').length;
if (o.json) console.log(JSON.stringify({ checked: res.length, high, results: res }, null, 1));
else {
  if (!deep) for (const r of res) console.log(`${r.status || 'ERR'} ${r.url}${r.final && r.final !== r.url ? ' -> ' + r.final : ''}  ${r.ms} ms${r.cache ? ' cache=' + r.cache : ''}${r.age ? ' age=' + r.age + 's' : ''}  "${r.title}"`);
  for (const r of rows) console.log(`${r.sev.padEnd(4)} ${r.id}  ${r.url}  ${r.msg}`);
  const by = {}; for (const r of rows) by[r.id] = (by[r.id] || 0) + 1;
  console.log(`live-reread: ${res.length} URL(s) read as a visitor · ${high} HIGH ${rows.filter(r => r.sev === 'MED').length} MED ${rows.filter(r => r.sev === 'LOW').length} LOW${Object.keys(by).length ? ' · ' + Object.entries(by).map(([k, v]) => k + '=' + v).join(' ') : ''}`);
}
process.exit(high ? 1 : 0);
