// Seeded self-test for n8n-soft200-guard. The "before"/"after" pair mirrors the lead workflow in our public
// n8n empty-response fix sample: HTTP 200 -> Map fields -> Append row (before) vs. a Check node + error workflow (after).
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const here = path.dirname(new URL(import.meta.url).pathname);
const scan = path.resolve(here, '../../skills/n8n-soft200-guard/scripts/scan.mjs');
const N = (name, type, extra = {}) => ({ name, type: 'n8n-nodes-base.' + type, typeVersion: 1, position: [0, 0], parameters: {}, ...extra });
const link = (...names) => Object.fromEntries(names.slice(0, -1).map((n, i) => [n, { main: [[{ node: names[i + 1], type: 'main', index: 0 }]] }]));
const sheet = N('Append row', 'googleSheets', { parameters: { operation: 'append' } });
const cases = {
  'before (demo sample)': { want: ['N8-no-empty-check', 'N6-no-error-workflow'], wf: { name: 'lead before', settings: {},
    nodes: [N('Every hour', 'scheduleTrigger'), N('Get leads', 'httpRequest', { parameters: { url: 'https://example.com/api/leads' } }), N('Map fields', 'set'), sheet],
    connections: link('Every hour', 'Get leads', 'Map fields', 'Append row') } },
  'after (demo sample)': { want: [], wf: { name: 'lead after', settings: { errorWorkflow: 'wf_alerts' },
    nodes: [N('Every hour', 'scheduleTrigger'), N('Get leads', 'httpRequest'), N('Check response', 'if'), N('Map fields', 'set'), sheet],
    connections: link('Every hour', 'Get leads', 'Check response', 'Map fields', 'Append row') } },
  'N1 never error': { want: ['N1-never-error-unchecked'], wf: { name: 'n1', settings: { errorWorkflow: 'x' },
    nodes: [N('Get', 'httpRequest', { parameters: { options: { response: { response: { neverError: true } } } } }), sheet], connections: link('Get', 'Append row') } },
  'N2 dangling error output': { want: ['N2-error-output-dangling'], wf: { name: 'n2', settings: { errorWorkflow: 'x' },
    nodes: [N('Send reply', 'telegram', { onError: 'continueErrorOutput' })], connections: {} } },
  'N3 error flows as data': { want: ['N3-continue-regular-output'], wf: { name: 'n3', settings: { errorWorkflow: 'x' },
    nodes: [N('Post', 'twitter', { onError: 'continueRegularOutput' }), N('Mark posted', 'airtable', { parameters: { operation: 'update' } })], connections: link('Post', 'Mark posted') } },
  'N7 webhook answers first': { want: ['N7-webhook-200-before-work'], wf: { name: 'n7', settings: {},
    nodes: [N('Lead form', 'webhook'), sheet], connections: link('Lead form', 'Append row') } },
};
let fail = 0;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'n8ng-'));
for (const [label, c] of Object.entries(cases)) {
  const f = path.join(dir, label.replace(/\W+/g, '_') + '.json');
  fs.writeFileSync(f, JSON.stringify(c.wf));
  let out; try { out = execFileSync('node', [scan, f, '--json']).toString(); } catch (e) { out = e.stdout.toString(); }
  const ids = JSON.parse(out).findings.filter(x => x.sev !== 'LOW').map(x => x.id);
  const ok = c.want.length === 0 ? ids.length === 0 : c.want.every(w => ids.includes(w));
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label.padEnd(26)} -> ${ids.join(', ') || '(none)'}`);
}
fs.rmSync(dir, { recursive: true, force: true });
console.log(fail ? `${fail} FAILED` : 'all seeded cases pass');
process.exit(fail ? 1 : 0);
