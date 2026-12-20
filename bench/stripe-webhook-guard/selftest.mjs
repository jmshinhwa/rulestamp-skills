// Seeded self-test: writes small handler files to a temp dir, runs scan.mjs, checks each rule fires (and the clean handler stays clean).
// Secret-looking strings are assembled at runtime so this repo never contains one.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const here = path.dirname(new URL(import.meta.url).pathname);
const scan = path.resolve(here, '../../skills/stripe-webhook-guard/scripts/scan.mjs');
const W = 'wh' + 'sec_' + 'AbCdEfGh12345678';
const cases = {
  'clean': { 'app/api/webhook/route.ts': `import Stripe from 'stripe';
export async function POST(req: Request) {
  const body = await req.text();
  const event = stripe.webhooks.constructEvent(body, req.headers.get('stripe-signature')!, process.env.STRIPE_WEBHOOK_SECRET!);
  if (await db.processedEvent.findUnique({ where: { id: event.id } })) return new Response(null, { status: 200 });
  switch (event.type) {
    case 'checkout.session.completed': { const s = event.data.object; if (s.payment_status === 'paid') await db.order.create({ data: { id: s.id } }); break; }
    case 'checkout.session.async_payment_succeeded': break;
    default: break;
  }
  await db.processedEvent.create({ data: { id: event.id } });
  return new Response(null, { status: 200 });
}` },
  'SW1-unverified-event': { 'routes/hook.js': `const stripe = require('stripe')(process.env.K);
app.post('/hook', async (req, res) => { const event = req.body; switch (event.type) { case 'invoice.paid': await db.insert(event); break; } res.json({ok:1}); });` },
  'SW1-fail-open': { 'server.py': `import stripe
def hook(request):
    if webhook_secret:
        event = stripe.Webhook.construct_event(request.data, sig, webhook_secret)
    else:
        event = request_data['type']
    if event['type'] == 'invoice.paid':
        pass
    return {'ok': True}` },
  'SW2-parsed-body': { 'app/api/stripe/route.ts': `import Stripe from 'stripe';
export async function POST(req: Request) { const body = await req.json();
  const event = stripe.webhooks.constructEvent(JSON.stringify(body), sig, process.env.S!);
  switch (event.type) { case 'invoice.paid': break; default: break } return Response.json({}) }` },
  'SW4-hardcoded-secret': { 'lib/stripe.ts': `import Stripe from 'stripe'; export const secret = '${W}';` },
  'SW5-unhandled-type-non-2xx': { 'api/hook.ts': `import Stripe from 'stripe';
export default async (req, res) => { const event = stripe.webhooks.constructEvent(raw, sig, process.env.S);
  switch (event.type) { case 'invoice.paid': break;
    default: return res.status(400).send('unhandled'); }
  res.json({ received: true }); }` },
  'SW9-unknown-event-type': { 'hook.js': `const stripe = require('stripe');
function h(event) { const e = stripe.webhooks.constructEvent(raw, sig, process.env.S); switch (event.type) { case 'customer.subscription.past_due': notify(); break; default: break; } }` },
};
let fail = 0;
for (const [want, files] of Object.entries(cases)) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swg-'));
  for (const [rel, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), body); }
  let out; try { out = execFileSync('node', [scan, dir, '--json']).toString(); } catch (e) { out = e.stdout.toString(); }
  const ids = JSON.parse(out).findings.filter(f => f.sev !== 'LOW').map(f => f.id);
  const ok = want === 'clean' ? ids.length === 0 : ids.includes(want);
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${want.padEnd(28)} -> ${ids.join(', ') || '(none)'}`);
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(fail ? `${fail} FAILED` : 'all seeded cases pass');
process.exit(fail ? 1 : 0);
