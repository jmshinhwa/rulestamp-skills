# n8n-soft200-guard — measured results

Date: 2026-12-20 (UTC). Scanner: `skills/n8n-soft200-guard/scripts/scan.mjs` (final version). Node v20.19.6.

## Data
- **enescingoz/awesome-n8n-templates** @ `827110332c21cbe000ab13f6d292d5adb1f1f8db`, license CC BY 4.0 (Copyright (c) 2024-2026 Enes Cingoz). 369 JSON files → 361 workflows, 4,757 nodes (sticky notes excluded), 8 non-workflow JSON skipped. These are public templates, so findings describe the templates as published, not anyone's live system.
- Considered and **not used**: Zie619/n8n-workflows (MIT, 2,061 files). Its files were machine-edited after collection — LangChain nodes rewritten to `noOp`, an unconnected "Error Handler" node added to 1,066 workflows, and identical `settings` blocks in every file — so they no longer show how real workflows are wired.
- Scan time: 0.50 s for all 361.

## Results (final rules, `--no-error-workflow-ok`)
| rule | sev | hits | workflows | judged real |
|---|---|---|---|---|
| N2-error-output-dangling | HIGH | 8 | 8 | **8 / 8** (all; by n8n's own semantics the execution is recorded as succeeded) |
| N8-no-empty-check | MED | 156 | 88 | **12 / 20** on a random sample (seed 99) |
| N3-continue-regular-output | MED | 11 | 8 | **4 / 11** (all) |
| N7-webhook-200-before-work | MED | 6 | 6 | **3 / 6** (all) |
| N4-continue-on-fail | MED | 1 | 1 | 0 / 1 |
| LOW (N1 3 · N3 29 · N4 6 · N5 17 · N8 95) | LOW | 150 | — | informational |
| N6-no-error-workflow (without the flag) | MED | 221 | 221 | true by definition; templates never ship an error-workflow id |

103 of 361 workflows have at least one HIGH/MED finding.

### What "real" meant
A finding is real when an empty or failed answer can reach a write or send **without anyone seeing a failure**. Examples judged real: AI output → Airtable/Sheets/Notion/Baserow row; scraped page → GPT → CRM note (a block page still returns 200); news page → "News of the day" email; tweet node set to continue → Airtable updated to "posted" even when the tweet failed; calendar reminder fails → sheet row still marked valid; AI re-ranker fails → webhook answers 200 with blank fields.
Judged false: the write ignores the answer; the next call fails loudly on empty input (image generation, `JSON.parse`, Twilio/Telegram empty text); a human reviews it first (Gmail draft, WordPress draft, send-and-wait); the path was an error-handling branch; POST calls that only compute (Apify run, model inference); deliberate "answer anyway" degradation in chatbots.

### N8 sample (seed 99, final version) — 12 real / 8 false
real: GA data→AI→Baserow ×2 · AI→LinkedIn post · FT page→Outlook email · image analysis→Airtable update · OpenAI (HTTP)→Airtable append · calendar slots→WhatsApp reply to a lead · agent report→Google Drive file · LLM→Airtable update · thread-create API→Supabase user row · screenshot scrape→vision agent→Sheets rows · OpenAI (continue)→WordPress post update.
false: screenshot→Apify run (compute) · screenshot→sheet via upload step · classifier→Airtable (fields from the form, not the AI) · agent→Outlook category (empty id fails loudly) · sheet details→create new sheet (answer unused) · blog→WordPress **draft** · agent→Twilio SMS (empty body rejected) · OpenAI→Notion via `JSON.parse` (throws on empty).

## How the rules changed (honest history)
- v0: 239 N8 MED hits; random 20 (seed 7) → **10 real**. False alarms were chat sends that fail loudly on empty text, binary uploads, an error-branch path, and model-inference POSTs counted as writes.
- v1 (chat sends/binary uploads → LOW; follow only success outputs): fresh random 20 (seed 2026) → **14 real**.
- v2 (sendAndWait → LOW; list reads and model/search POSTs are not writes): fresh random 20 (seed 314159) → **12 real**.
- Final (explicit 4xx/5xx `Respond to Webhook` is not bad data; Google Sheets with no operation and no columns is a read; N5 demoted to LOW after 0 of 8 sampled hits were real — `alwaysOutputData` before an upsert is usually deliberate): fresh random 20 (seed 99) → **12 real**. This is the number we quote.
- Recall was not measured (we did not hand-audit all 361 workflows for paths the scanner missed).

## Seeded self-test
`node bench/n8n-soft200-guard/selftest.mjs` — 6 small workflows. The first two mirror our public n8n empty-response fix sample: *before* (Schedule → HTTP → Set → Sheets append, no check, no error workflow) must raise N8 and N6; *after* (IF "Check response" before the write + error workflow set) must raise nothing. Result 2026-12-20: 6/6 pass.

## Reproduce
```
git clone https://github.com/enescingoz/awesome-n8n-templates && cd awesome-n8n-templates && git checkout 827110332c21cbe000ab13f6d292d5adb1f1f8db
node <repo>/skills/n8n-soft200-guard/scripts/scan.mjs . --no-error-workflow-ok --json
```
