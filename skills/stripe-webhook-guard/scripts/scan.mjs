#!/usr/bin/env node
// stripe-webhook-guard · scan.mjs — zero dependencies, Node >= 18. MIT, Rulestamp.
// Points at Stripe webhook code that can lose or fake money. It only points: the agent opens each hit and judges.
import fs from 'node:fs';
import path from 'node:path';

const HELP = `usage: node scan.mjs [repo-dir=.] [--json] [--include-tests]
Scans .js .ts .mjs .cjs .jsx .tsx .py for Stripe webhook handlers.
Exit 0 = no HIGH finding · 1 = HIGH finding(s) · 2 = usage error.`;

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) { console.log(HELP); process.exit(0); }
const asJson = args.includes('--json');
const withTests = args.includes('--include-tests');
const root = path.resolve(args.find(a => !a.startsWith('--')) || '.');
if (!fs.existsSync(root)) { console.error('no such dir: ' + root); process.exit(2); }

const EXT = new Set(['.js', '.ts', '.mjs', '.cjs', '.jsx', '.tsx', '.py']);
const SKIP_DIR = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'out', 'vendor', '.venv', 'venv', '__pycache__', 'coverage', '.turbo', '.vercel', 'site-packages']);
const TEST_RE = /(^|[\/\\])(tests?|__tests__|e2e|spec|fixtures?|mocks?|__mocks__)([\/\\])|\.(test|spec)\.[a-z]+$|(^|[\/\\])test_[^\/\\]+\.py$|_test\.py$/i;

function* walk(dir) {
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIR.has(e.name)) yield* walk(p); }
    else if (EXT.has(path.extname(e.name))) yield p;
  }
}

const EVT = String.raw`(?:checkout\.session\.[a-z_.]+|customer\.subscription\.[a-z_.]+|invoice\.[a-z_.]+|payment_intent\.[a-z_.]+|charge\.[a-z_.]+|customer\.(?:created|updated|deleted)|product\.(?:created|updated|deleted)|price\.(?:created|updated|deleted)|account\.updated)`;
const EVT_LIT = new RegExp(`['"\`]${EVT}['"\`]`);
const DISPATCH = new RegExp(String.raw`(?:case\s*|={2,3}\s*|\.has\(\s*[\w.]*\s*|in\s*[\(\[{][^\n]*?)['"\`]${EVT}['"\`]|['"\`]${EVT}['"\`]\s*(?:={2,3}|:\s*[\w.]+[,\n}])|(?:\.type|\[['"]type['"]\])\s*={2,3}\s*['"\`]${EVT}`);
const VERIFY = /constructEvent(?:Async)?\s*\(|construct_event\s*\(|webhooks\.signature\.verifyHeader|WebhookSignature\.verify_header|verify_header\s*\(|validateWebhook|stripe\.webhooks\.generateTestHeaderString/;
const EVENT_ID = /\bevent(?:\.id\b|\[\s*['"]id['"]\s*\]|\.get\(\s*['"]id['"])|\b(?:event_?id|stripe_?event_?id|processed_?events?|webhook_events|idempoten\w*)\b/i;
// Event names Stripe really sends, for the prefixes we check (SW9). Unknown names under these prefixes never fire.
const KNOWN = {
  'customer.subscription.': 'created deleted paused pending_update_applied pending_update_expired resumed trial_will_end updated',
  'checkout.session.': 'async_payment_failed async_payment_succeeded completed expired',
  'payment_intent.': 'amount_capturable_updated canceled created partially_funded payment_failed processing requires_action succeeded',
  'invoice.': 'created deleted finalization_failed finalized marked_uncollectible overdue overpaid paid payment_action_required payment_failed payment_succeeded sent upcoming updated voided will_be_due payment.overpaid',
};

const findings = [];
const mask = s => s.length <= 8 ? '****' : s.slice(0, 4) + '****' + s.slice(-2);
function add(sev, id, file, line, msg) { findings.push({ sev, id, file: path.relative(root, file) || path.basename(file), line, msg }); }
function lineOf(text, idx) { let n = 1; for (let i = 0; i < idx && i < text.length; i++) if (text.charCodeAt(i) === 10) n++; return n; }

// first argument of a call starting at index of '(' — balanced parens, stops at top-level comma
function firstArg(text, openIdx) {
  let depth = 0, out = '';
  for (let i = openIdx + 1; i < text.length && i < openIdx + 600; i++) {
    const c = text[i];
    if ('([{'.includes(c)) depth++;
    if (')]}'.includes(c)) { if (depth === 0) break; depth--; }
    if (c === ',' && depth === 0) break;
    out += c;
  }
  return out.trim();
}

const files = [];
for (const f of walk(root)) {
  const rel = path.relative(root, f);
  if (!withTests && TEST_RE.test(rel)) continue;
  let t; try { t = fs.readFileSync(f, 'utf8'); } catch { continue; }
  if (t.length > 2_000_000) continue;
  files.push({ f, rel, t });
}

const repoText = files.map(x => x.t).join('\n');
const repoVerifies = VERIFY.test(repoText);
const globalJson = files.filter(x => /app\.use\(\s*(?:express|bodyParser)\.json\(/.test(x.t));
const rawRouteRepo = /express\.raw\(|bodyParser\.raw\(|verify\s*:\s*\(?\s*req|rawBody\s*=|bodyParser\s*:\s*false/.test(repoText);

const handlers = [];
for (const x of files) {
  const { f, rel, t } = x;
  const isStripe = /stripe/i.test(t);
  // SW4 hard-coded secrets (any file that is not an example/env template)
  if (!/\.example|sample|template/i.test(rel)) {
    for (const m of t.matchAll(/['"`](whsec_[A-Za-z0-9]{8,}|sk_live_[A-Za-z0-9]{8,}|rk_live_[A-Za-z0-9]{8,})['"`]/g))
      add('HIGH', 'SW4-hardcoded-secret', f, lineOf(t, m.index), `secret literal ${mask(m[1])} in code — move to env, rotate it in the Stripe dashboard`);
    for (const m of t.matchAll(/['"`](sk_test_[A-Za-z0-9]{8,})['"`]/g))
      add('MED', 'SW4-hardcoded-secret', f, lineOf(t, m.index), `test key literal ${mask(m[1])} in code — move to env`);
  }
  if (!isStripe) continue;

  // SW2 parsed body passed to verification
  for (const m of t.matchAll(/(constructEvent(?:Async)?|construct_event)\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const a1 = firstArg(t, open);
    const ln = lineOf(t, m.index);
    const before = t.slice(Math.max(0, m.index - 1500), m.index);
    // third argument literal secret placeholder
    const callTxt = t.slice(open, open + 400);
    const lit = callTxt.match(/,\s*['"`]([^'"`\n]{6,})['"`]\s*\)/);
    if (lit && !/^whsec_/.test(lit[1])) add('MED', 'SW4-literal-secret', f, ln, `webhook secret passed as a string literal ("${lit[1].slice(0, 24)}") — read it from env`);
    if (/JSON\.stringify\s*\(|json\.dumps\s*\(/.test(a1)) { add('HIGH', 'SW2-parsed-body', f, ln, `verification gets re-serialized JSON (${a1.slice(0, 60)}) — bytes differ from what Stripe signed; pass the raw body`); continue; }
    if (/request\.(?:json|get_json)\b|await\s+request\.json\(\)|req\.json\(\)/.test(a1)) { add('HIGH', 'SW2-parsed-body', f, ln, `verification gets parsed JSON (${a1.slice(0, 60)}) — pass the raw body`); continue; }
    const v = a1.match(/^[A-Za-z_$][\w$]*$/);
    if (v) {
      const asg = before.match(new RegExp(String.raw`\b${v[0]}\s*(?::[^=\n]+)?=\s*(?:await\s+)?([^\n;]+)`, 'g'));
      const last = asg ? asg[asg.length - 1] : '';
      if (/\.json\(\)|JSON\.stringify|json\.dumps|get_json|request\.json\b/.test(last)) { add('HIGH', 'SW2-parsed-body', f, ln, `${v[0]} comes from parsed JSON (${last.trim().slice(0, 60)}) — pass the raw body`); continue; }
    }
    if (/^(?:req|request)\.body$/.test(a1)) {
      const pagesApi = /(^|[\/\\])pages[\/\\]api[\/\\]/.test(rel);
      if (pagesApi && !/bodyParser\s*:\s*false/.test(t)) add('HIGH', 'SW2-parsed-body', f, ln, 'Next.js pages API parses the body unless `export const config = { api: { bodyParser: false } }` — verification sees parsed JSON');
      else if (globalJson.length && !rawRouteRepo) add('HIGH', 'SW2-parsed-body', f, ln, `req.body after global express.json() (${globalJson[0].rel}) and no express.raw() for this route — verification sees parsed JSON`);
      else if (!pagesApi && !/\.py$/.test(rel) && !rawRouteRepo) add('MED', 'SW2-parsed-body', f, ln, 'req.body passed to verification — confirm this route gets a raw Buffer (express.raw({type:"application/json"}) mounted before any json parser)');
    }
  }

  // handler files: Stripe event names used in a dispatch
  if ((EVT_LIT.test(t) && DISPATCH.test(t)) || /switch\s*\(\s*\w*(?:event|evt)\w*\.type\s*\)/i.test(t)) handlers.push(x);

  // SW1 fail-open: verification only runs when a secret is set; the else-branch trusts the body
  for (const m of t.matchAll(/\bif\s*\(?\s*([\w.]*(?:secret|SECRET)[\w.]*)\s*\)?\s*[:{]/g)) {
    const seg = t.slice(m.index, m.index + 1400);
    const v = seg.search(VERIFY);
    if (v < 0) continue;
    const el = seg.slice(v).search(/\belse\b/);
    if (el < 0) continue;
    const after = seg.slice(v + el, v + el + 260);
    if (/(?:req|request)\.body\b|request_data\s*\[|request\.json|get_json|JSON\.parse\s*\(|json\.loads\s*\(/.test(after))
      add('HIGH', 'SW1-fail-open', f, lineOf(t, m.index), `signature is checked only when ${m[1]} is set; the else-branch trusts the raw request — an unset env var turns verification off silently`);
  }

  // SW6 fulfillment on success / return page
  if (/success|thank|return|complete|confirm/i.test(rel) && /checkout\.sessions\.retrieve|checkout\.Session\.retrieve/.test(t)
      && /\.(create|update|upsert|insert)\s*\(|\.save\s*\(|send(?:Email|Mail)\s*\(|\.objects\.create\(/.test(t))
    add('MED', 'SW6-fulfil-on-return-page', f, lineOf(t, t.search(/checkout\.(?:s|S)ession(?:s)?\.retrieve/)), 'writes after retrieving the Checkout Session on a return page — buyers who close the tab are never fulfilled and reloads can repeat it; fulfil in the webhook (keep this page read-only)');
}

for (const x of handlers) {
  const { f, rel, t } = x;
  const fe = t.search(EVT_LIT), fs2 = t.search(/switch\s*\(/);
  const firstEvt = lineOf(t, fe >= 0 ? fe : Math.max(0, fs2));
  // SW1 unverified event
  const bodyAsEvent = t.match(/(?:const|let|var)\s+(?:event|evt|stripeEvent)\s*(?::[^=\n]+)?=\s*(?:await\s+)?(?:req|request)\.(?:body|json\(\))|^\s*(?:event|evt)\s*=\s*(?:json\.loads\(\s*request\.(?:data|body)|request\.(?:json|get_json\(\)|data))/m);
  if (bodyAsEvent) add('HIGH', 'SW1-unverified-event', f, lineOf(t, bodyAsEvent.index), `event taken straight from the request body (${bodyAsEvent[0].trim().slice(0, 50)}) — anyone can POST a fake "paid" event`);
  else if (!repoVerifies) add('HIGH', 'SW1-no-signature-check', f, firstEvt, 'handles Stripe events but the repo never calls constructEvent / construct_event — anyone can POST a fake event');

  // SW5 non-2xx (or throw) for unhandled event types
  for (const m of t.matchAll(/\bdefault\s*:/g)) {
    const seg = t.slice(m.index, m.index + 320).split('\n').slice(0, 7).join('\n');
    const end = seg.search(/\n\s*(?:case\s|\})/);
    const body = end > 0 ? seg.slice(0, end) : seg;
    if (/status\(\s*[45]\d\d|status\s*:\s*[45]\d\d|throw\s+new\s+\w*Error|throw\s+\w+/.test(body))
      if (/\.(?:has|includes)\(\s*\w*(?:event|evt)\w*\.type\s*\)/i.test(t)) add('LOW', 'SW5-unhandled-type-non-2xx', f, lineOf(t, m.index), 'default branch answers 4xx/throws, but it sits behind an allow-list of event types — only bites if a listed type has no case; keep the list and the cases in sync');
      else add('HIGH', 'SW5-unhandled-type-non-2xx', f, lineOf(t, m.index), 'unhandled event types answer 4xx/5xx or throw — Stripe retries them for days and may disable the endpoint; answer 2xx and ignore');
  }
  for (const m of t.matchAll(/^\s*else\s*:\s*\n((?:[ \t]+[^\n]*\n){1,4})/gm)) {
    if (/status(?:_code)?\s*=\s*[45]\d\d|HttpResponse(?:BadRequest)?\(\s*status\s*=\s*4|raise\s+\w+/.test(m[1]) && /type/.test(t.slice(Math.max(0, m.index - 600), m.index)))
      add('MED', 'SW5-unhandled-type-non-2xx', f, lineOf(t, m.index), 'else-branch after event-type checks answers 4xx or raises — if it catches unhandled types, Stripe will retry them');
  }

  // SW9 event names Stripe never sends (the branch is dead code)
  for (const m of t.matchAll(/['"`]((customer\.subscription\.|checkout\.session\.|payment_intent\.|invoice\.)([a-z_.]+))['"`]/g)) {
    if (!KNOWN[m[2]].split(' ').includes(m[3]))
      add('MED', 'SW9-unknown-event-type', f, lineOf(t, m.index), `"${m[1]}" is not an event Stripe sends — this branch never runs (statuses like past_due/unpaid arrive as customer.subscription.updated)`);
  }

  // SW5b early 4xx after verification but before any event-type check (JS/TS)
  if (!/\.py$/.test(rel)) {
    const vm = t.search(/constructEvent(?:Async)?\s*\(/);
    const dm = t.search(DISPATCH);
    if (vm >= 0 && dm > vm) {
      let i = t.indexOf('catch', vm);
      if (i >= 0 && i < dm) {
        let j = t.indexOf('{', i), depth = 0;
        for (; j < t.length; j++) { if (t[j] === '{') depth++; else if (t[j] === '}' && --depth === 0) break; }
        const mid = t.slice(j + 1, dm);
        const e4 = mid.search(/status\(\s*4\d\d|status\s*:\s*4\d\d/);
        if (j < dm && e4 >= 0) add('MED', 'SW5-early-4xx', f, lineOf(t, j + 1 + e4), 'answers 4xx after verification but before checking event.type — every other event type sent to this endpoint fails and is retried; check the type first, answer 2xx for types you ignore');
      }
    }
  }

  // SW3 duplicate delivery guard
  const near = [x, ...files.filter(y => y !== x && path.dirname(y.f) === path.dirname(f))];
  // duplicates only hurt non-idempotent effects: inserts, sends, increments (Stripe API calls themselves are ignored)
  const EFFECT = /\.(?:create|createMany|insert|insertOne|insertMany|save|increment|push)\s*\(|INSERT\s+INTO|\bsend\w*\s*\(|\.emails?\.|sendMail|\{\s*increment\s*:|credits?\s*[+-]=|\bcapture\s*\(/i;
  const hasEffect = near.some(y => y.t.split('\n').some(l => !/\bstripe\w*\s*[.(]|getStripe\(\)|\bres\.(?:status|send|json)|\.status\(\s*\d{3}\s*\)\.send|^\s*\.(?:send|json|end)\s*\(/i.test(l) && EFFECT.test(l)));
  if (hasEffect && !near.some(y => EVENT_ID.test(y.t)))
    add('MED', 'SW3-no-dedupe', f, firstEvt, 'creates/sends something but nothing stores or checks event.id — Stripe can deliver the same event more than once; record processed event ids or make the write idempotent (upsert on a unique key)');

  // SW7 checkout completed without payment_status / async success
  if (/['"`]checkout\.session\.completed['"`]/.test(t) && !/payment_status|paymentStatus/.test(t) && !/async_payment_succeeded/.test(t)) {
    const relFiles = files.filter(y => path.dirname(y.f) === path.dirname(f) || y.t.includes('checkout.session.completed'));
    const pmt = [...repoText.matchAll(/payment_method_types['"]?\s*[:=]\s*\[([^\]]*)\]/g)].map(m => m[1]);
    const instantOnly = pmt.length && pmt.every(l => l.split(',').map(v => v.replace(/['"`\s]/g, '')).filter(Boolean).every(v => /^(card|paypal|link|apple_pay|google_pay|cashapp)$/.test(v)));
    if (!instantOnly && !relFiles.some(y => /payment_status|paymentStatus|async_payment_succeeded/.test(y.t)))
      add('LOW', 'SW7-completed-not-paid', f, lineOf(t, t.search(/['"`]checkout\.session\.completed/)), 'checkout.session.completed handled without checking payment_status — with delayed methods (bank debits, vouchers) the session completes unpaid; also handle checkout.session.async_payment_succeeded / _failed');
  }

  // SW8 slow calls inside the handler (info)
  const slow = t.match(/await\s+[\w.]*(?:send(?:Email|Mail)|resend(?:\.\w+)+|transporter\.sendMail|openai\.\w+|anthropic\.\w+|fetch)\s*\(/);
  if (slow) add('LOW', 'SW8-slow-before-2xx', f, lineOf(t, slow.index), `slow call inside the webhook (${slow[0].slice(0, 40)}) — answer 2xx fast and do long work in a queue`);
}

const order = { HIGH: 0, MED: 1, LOW: 2 };
findings.sort((a, b) => order[a.sev] - order[b.sev] || a.file.localeCompare(b.file) || a.line - b.line);
const summary = { root, handlers: handlers.map(h => h.rel), verifiesSomewhere: repoVerifies, high: findings.filter(x => x.sev === 'HIGH').length, med: findings.filter(x => x.sev === 'MED').length, low: findings.filter(x => x.sev === 'LOW').length };
if (asJson) console.log(JSON.stringify({ summary, findings }, null, 1));
else {
  for (const x of findings) console.log(`${x.sev.padEnd(4)} ${x.id}  ${x.file}:${x.line}  ${x.msg}`);
  console.log(`stripe-webhook-guard: ${handlers.length} handler file(s) · signature check in repo: ${repoVerifies ? 'yes' : 'NO'} · HIGH ${summary.high} · MED ${summary.med} · LOW ${summary.low}`);
  if (!handlers.length) console.log('no Stripe webhook handler found (looked for Stripe event names used in a switch/if/dispatch).');
}
process.exitCode = summary.high ? 1 : 0; // exitCode, not exit(): exit() can cut large output on a pipe
