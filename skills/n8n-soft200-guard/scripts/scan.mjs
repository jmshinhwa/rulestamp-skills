#!/usr/bin/env node
// n8n-soft200-guard · scan.mjs — zero dependencies, Node >= 18. MIT, Rulestamp.
// Reads exported n8n workflow JSON and points at wiring that lets a run turn green while the work silently did not happen.
import fs from 'node:fs';
import path from 'node:path';

const HELP = `usage: node scan.mjs <workflow.json | folder> [more paths] [--json] [--no-error-workflow-ok]
Reads n8n workflow exports (one workflow, an array of workflows, or {data: workflow}).
--no-error-workflow-ok  do not report N6 (use for public templates, which never ship an error workflow id)
Exit 0 = no HIGH finding · 1 = HIGH finding(s) · 2 = usage error.`;

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h') || !args.filter(a => !a.startsWith('--')).length) { console.log(HELP); process.exit(args.length ? 0 : 2); }
const asJson = args.includes('--json');
const skipN6 = args.includes('--no-error-workflow-ok');
const inputs = args.filter(a => !a.startsWith('--')).map(a => path.resolve(a));

function* jsonFiles(p) {
  let st; try { st = fs.statSync(p); } catch { return; }
  if (st.isFile()) { if (p.endsWith('.json')) yield p; return; }
  for (const e of fs.readdirSync(p, { withFileTypes: true })) {
    if (['node_modules', '.git'].includes(e.name)) continue;
    const q = path.join(p, e.name);
    if (e.isDirectory()) yield* jsonFiles(q); else if (e.name.endsWith('.json')) yield q;
  }
}

const short = t => (t || '').replace(/^n8n-nodes-base\./, '').replace(/^@n8n\/n8n-nodes-langchain\./, 'lc.');
const CHECK = /^(if|filter|switch|code|function|functionItem|stopAndError|compareDatasets|removeDuplicates)$/;
const WRITE_TYPE = /^(googleSheets|airtable|notion|postgres|mySql|microsoftSql|mongoDb|supabase|slack|telegram|gmail|emailSend|discord|microsoftTeams|microsoftOutlook|whatsApp|twilio|hubspot|wordpress|linkedIn|twitter|baserow|nocoDb|googleDocs|sendGrid|mailchimp|mailgun|mattermost|pipedrive|salesforce|zendesk|jira|trello|asana|clickUp|mondayCom|googleCalendar|stripe|shopify|wooCommerce|redis|elasticsearch|s3|awsS3|googleDrive|dropbox|ftp|respondToWebhook)$/;
const READ_OP = /^(get|getAll|read|lookup|search|list|download|getMany|find|select)/i;
const AI = /^lc\.(agent|chainLlm|chainSummarization|chainRetrievalQa|informationExtractor|textClassifier|sentimentAnalysis|openAi|anthropic|googleGemini|mistralAi|ollama)/;

function isWrite(n) {
  const t = short(n.type);
  const p = n.parameters || {};
  const op = String(p.operation || '');
  // POST to a model/inference API computes an answer; it is not a durable write
  if (t === 'httpRequest') return /^(POST|PUT|PATCH|DELETE)$/i.test(String(p.method || p.requestMethod || '')) && !/\/(?:search|query|list)\b|\/object\/list\/|api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis|elevenlabs\.io|replicate\.com|\/ai\/run\/|api-inference\.huggingface|api\.groq\.com|openrouter\.ai|api\.mistral\.ai|api\.deepseek\.com/i.test(String(p.url || ''));
  if (t === 'respondToWebhook') return !(Number((p.options || {}).responseCode) >= 400);   // an explicit error response is not bad data
  if (t === 'googleSheets' && !op && !p.columns && !p.fieldsUi) return false;                   // no operation + no columns = a read
  if (!WRITE_TYPE.test(t)) return false;
  if (op && READ_OP.test(op)) return false;
  if (p.returnAll !== undefined || p.limit !== undefined && !op) return false;   // list reads
  if (t === 'googleDrive' || t === 's3' || t === 'awsS3' || t === 'dropbox' || t === 'ftp') return /upload|create|update|copy|move|delete|share/i.test(op);
  return true;
}
const isTrigger = n => /trigger$/i.test(short(n.type)) || /^(webhook|cron|interval|formTrigger|scheduleTrigger)$/.test(short(n.type));
const isManual = n => /^(manualTrigger|start|executeWorkflowTrigger|lc\.chatTrigger|chatTrigger)$/.test(short(n.type));
const NAT_OUT = { if: 2, splitInBatches: 2, compareDatasets: 4, filter: 1 };

const findings = [];
let wfCount = 0, nodeCount = 0, skipped = 0;

function scanWorkflow(wf, file, label) {
  if (!wf || !Array.isArray(wf.nodes) || typeof wf.connections !== 'object') { skipped++; return; }
  wfCount++;
  const nodes = wf.nodes.filter(n => short(n.type) !== 'stickyNote');
  nodeCount += nodes.length;
  const byName = new Map(nodes.map(n => [n.name, n]));
  const out = name => ((wf.connections[name] || {}).main || []);
  const next = name => out(name).flat().filter(Boolean).map(c => byName.get(c.node)).filter(Boolean);
  const add = (sev, id, node, msg) => findings.push({ sev, id, file, workflow: label || wf.name || '', node: node ? node.name : '', msg });

  // first write/send reachable without passing a check node (BFS over main outputs)
  function unguardedWrite(start, firstHops = null, skipRespond = false) {
    const seen = new Set([start.name]);
    let q = firstHops || next(start.name);
    while (q.length) {
      const nq = [];
      for (const n of q) {
        if (seen.has(n.name)) continue; seen.add(n.name);
        if (n.disabled) continue;
        if (CHECK.test(short(n.type))) continue;
        if (isWrite(n) && !(skipRespond && short(n.type) === 'respondToWebhook')) return n;
        nq.push(...next(n.name));
      }
      q = nq;
    }
    return null;
  }

  const unattended = nodes.some(n => isTrigger(n) && !isManual(n) && !n.disabled);
  const settings = wf.settings || {};

  for (const n of nodes) {
    if (n.disabled) continue;
    const t = short(n.type);
    const p = n.parameters || {};

    // N1 HTTP Request that never errors
    if (t === 'httpRequest') {
      const o = p.options || {};
      const ne = ((o.response || {}).response || {}).neverError ?? o.neverError;
      if (ne === true) {
        const w = unguardedWrite(n);
        if (w) add('HIGH', 'N1-never-error-unchecked', n, `"Never Error" is on, and the result reaches "${w.name}" (${short(w.type)}) with no IF/Filter/Code check — 4xx/5xx answers are written or sent as if they were data`);
        else add('LOW', 'N1-never-error', n, '"Never Error" is on — make sure a later node checks statusCode / body');
      }
    }

    // N2 error output wired to nothing
    if (n.onError === 'continueErrorOutput' && !/^(switch|textClassifier|lc\.textClassifier)$/.test(t)) {
      const nat = NAT_OUT[t] ?? 1;
      const errOut = out(n.name)[nat];
      if (!errOut || !errOut.length)
        add('HIGH', 'N2-error-output-dangling', n, `"On Error: Continue (using error output)" but the error output goes nowhere — failures are dropped and the execution shows as succeeded`);
    }

    // N3/N4 error item continues as normal data
    const regular = n.onError === 'continueRegularOutput' || n.continueOnFail === true;
    if (regular) {
      const id = n.continueOnFail === true && n.onError !== 'continueRegularOutput' ? 'N4-continue-on-fail' : 'N3-continue-regular-output';
      const w = unguardedWrite(n);
      if (w) add('MED', id, n, `on failure the error item flows on as normal data and reaches "${w.name}" (${short(w.type)}) unchecked — a blank or error row gets written/sent, the run stays green`);
      else add('LOW', id, n, 'on failure the error item flows on as normal data — check for `error` before using it');
    }

    // N5 alwaysOutputData into a write
    if (n.alwaysOutputData === true && !CHECK.test(t)) {
      const w = unguardedWrite(n);
      if (w) add('LOW', 'N5-always-output-into-write', n, `"Always Output Data" emits an empty item when nothing came back, and it reaches "${w.name}" (${short(w.type)}) unchecked — empty rows/messages`);
    }

    // N8 HTTP/AI answer used without any emptiness/shape check before a write
    if ((t === 'httpRequest' && !isWrite(n)) || AI.test(t)) {
      // follow only the success output(s); an error output is already an error-handling path
      const succ = n.onError === 'continueErrorOutput' ? out(n.name).slice(0, NAT_OUT[t] ?? 1).flat().filter(Boolean).map(c => byName.get(c.node)).filter(Boolean) : null;
      const w = unguardedWrite(n, succ, true);
      // chat sends and binary uploads usually fail loudly on an empty answer (the API rejects empty text / no file) -> LOW
      const wp = (w && w.parameters) || {};
      // loud = the API rejects an empty answer (chat text, file uploads) or a human approves it first (sendAndWait)
      const loud = w && (/^(telegram|slack|discord|mattermost|microsoftTeams|whatsApp)$/.test(short(w.type)) || wp.binaryData === true || wp.sendBinaryData === true || /multipart|binaryData/.test(String(wp.contentType || '')) || wp.operation === 'sendAndWait');
      if (w && !(t === 'httpRequest' && (((p.options || {}).response || {}).response || {}).neverError === true))
        add(loud ? 'LOW' : 'MED', 'N8-no-empty-check', n, `${t === 'httpRequest' ? 'HTTP answer' : 'AI output'} goes to "${w.name}" (${short(w.type)}) with no IF/Filter/Code in between — a 200 with an empty body, {} or [] is written/sent as real data`);
    }

    // N7 webhook answers 200 before the work runs, and nothing alerts on failure
    if (t === 'webhook') {
      const rm = p.responseMode || 'onReceived';
      if (rm === 'onReceived' && !settings.errorWorkflow && unguardedWrite(n))
        add('MED', 'N7-webhook-200-before-work', n, 'Webhook answers "Immediately" (200 before the workflow runs) and there is no error workflow — the caller is told OK even when the writes fail, and nobody else is told');
    }
  }

  // N6 unattended workflow without an error workflow
  if (!skipN6 && unattended && !settings.errorWorkflow)
    add('MED', 'N6-no-error-workflow', null, 'runs unattended (schedule/webhook/app trigger) but settings.errorWorkflow is empty — when it fails, nobody is told');
}

for (const inp of inputs) for (const f of jsonFiles(inp)) {
  let d; try { d = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { skipped++; continue; }
  const rel = path.relative(process.cwd(), f) || f;
  if (Array.isArray(d)) d.forEach((w, i) => scanWorkflow(w, rel, (w && w.name) || `#${i}`));
  else if (d && d.data && d.data.nodes) scanWorkflow(d.data, rel);
  else scanWorkflow(d, rel);
}

const order = { HIGH: 0, MED: 1, LOW: 2 };
findings.sort((a, b) => order[a.sev] - order[b.sev] || a.file.localeCompare(b.file));
const count = s => findings.filter(x => x.sev === s).length;
const summary = { workflows: wfCount, nodes: nodeCount, notWorkflow: skipped, high: count('HIGH'), med: count('MED'), low: count('LOW') };
if (asJson) console.log(JSON.stringify({ summary, findings }, null, 1));
else {
  for (const x of findings) console.log(`${x.sev.padEnd(4)} ${x.id}  ${x.file}${x.node ? ` · "${x.node}"` : ''}  ${x.msg}`);
  console.log(`n8n-soft200-guard: ${wfCount} workflow(s), ${nodeCount} nodes · HIGH ${summary.high} · MED ${summary.med} · LOW ${summary.low}${skipped ? ` · ${skipped} non-workflow JSON skipped` : ''}`);
}
process.exitCode = summary.high ? 1 : 0; // exitCode, not exit(): exit() can cut large output on a pipe
