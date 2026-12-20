---
name: n8n-soft200-guard
description: Reads exported n8n workflow JSON and points at wiring that lets a run show "Succeeded" while the work did not happen — error outputs wired to nothing, errors flowing on as data, "Never Error" HTTP calls, empty 200 answers written to Sheets/Airtable/CRMs unchecked, webhooks that answer 200 first, no error workflow. Use when building, reviewing or debugging n8n workflows.
license: MIT
metadata:
  author: Rulestamp
  version: "1.0.0"
---

# n8n Soft-200 Guard

The worst n8n failure is the green one. An API answers HTTP 200 with an empty body, `{}`, `[]` or a sign-in page; n8n sees no error; the run is marked Succeeded; a blank row lands in the sheet; nobody is told. Uptime pings do not see this, because the workflow did run. This skill finds the wiring that allows it in the workflow file itself.

Why it exists: an uptime or heartbeat monitor tells you n8n is alive, not that a run did its job. A workflow can answer 200, mark itself "Succeeded" and write nothing — and most of the settings behind that are visible in the exported workflow JSON.

## When to use
- Before you activate or hand over a workflow that writes or sends something (Sheets, Airtable, Notion, CRM, email, database, WordPress).
- When someone says: "it ran but nothing was saved", "blank rows", "the client noticed before we did", "it was dead for days".
- When reviewing workflows exported from n8n (Workflow → Download), from git, or from the n8n API.

## Steps
1. Export the workflow(s) to JSON, then run:
   `node <this-skill-dir>/scripts/scan.mjs path/to/workflow.json` (a folder works too; `--json` for machine output; `--no-error-workflow-ok` for public templates, which never ship an error-workflow id).
2. For every HIGH and MED line, open the node in the editor (or the JSON) and follow the path to the write it names. Decide: can an empty or failed answer reach that write without anyone noticing? (see "Judge each finding").
3. Fix with the smallest change: an IF/Filter right after the HTTP/AI node that checks the thing the write needs (status code, non-empty field, item count), routed to Stop and Error on failure; connect error outputs; set an error workflow in Workflow Settings.
4. Prove it: run once with a good answer and once with an empty one (pin `{}` on the HTTP node). The empty run must fail or alert, and must not write.

## What the scanner checks
| id | sev | what | why it bites |
|---|---|---|---|
| N2-error-output-dangling | HIGH | node set to "Continue (using error output)" with nothing connected to the error output | failed items vanish and the execution is recorded as succeeded |
| N1-never-error-unchecked | HIGH | HTTP Request with "Never Error" on, and its result reaches a write with no IF/Filter/Code in between | 4xx/5xx bodies are saved or sent as data |
| N8-no-empty-check | MED | HTTP Request or AI node whose answer reaches a write/send with no IF/Filter/Switch/Code in between | a 200 with an empty body, `{}`, `[]` or a block page becomes a blank row / empty email / junk note |
| N3-continue-regular-output · N4-continue-on-fail | MED | "Continue (regular output)" or legacy Continue On Fail, then a write | the error item flows on as normal data; e.g. the post failed but the row is updated to "posted" |
| N7-webhook-200-before-work | MED | Webhook "Respond: Immediately" + writes + no error workflow | the caller is told OK even when the writes fail, and nobody else hears about it |
| N6-no-error-workflow | MED | schedule/webhook/app trigger but `settings.errorWorkflow` is empty | when it fails, nobody is told |
| N5, N1 (no write), N3/N4 (no write), N8 into chat/file/approval | LOW | informational | chat APIs and uploads usually reject an empty answer loudly; human-approval steps show it to a person |

The scanner treats IF, Filter, Switch, Code, Function, Stop and Error, Compare Datasets and Remove Duplicates as "a check happened". It does not read the expression inside them.

## Judge each finding
- N8 is a false alarm when: the write does not use the answer (e.g. it sends a fixed text), an empty answer makes the next API call fail loudly (empty prompt to an image model, `JSON.parse` of empty text), or a human reviews the result before it goes out (drafts, send-and-wait approval). It is real when the write takes fields from the answer (Sheets/Airtable/Notion/CRM/DB/email body/WordPress).
- N3 is often deliberate graceful degradation (memory lookup failed, answer anyway). It is real when the next write records success or state ("status = posted", "valid"), or answers a caller.
- N7 is fine for chat platforms that require a fast acknowledgement (Slack, LINE). It is real for forms and lead capture.
- A Code node counts as a check even if it checks nothing; read it.

## Don't
- Don't fix by turning on "Always Output Data" or "Continue" — that hides the failure instead of catching it.
- Don't add a check that only tests `$json` exists; test the field the write needs, or `$input.all().length > 0`.
- Don't call it fixed without the empty-answer run.

## Measured (2026-12-20)
361 public n8n workflows (enescingoz/awesome-n8n-templates, CC BY 4.0), scanned in 0.5 s: 8 workflows with an error output wired to nothing (8/8 confirmed by reading); 156 unchecked HTTP/AI→write paths in 88 workflows, of which 12 of a random 20 were judged real; 221 unattended workflows ship without an error workflow (normal for templates — you must add one after import). Details and every judgment: `bench/n8n-soft200-guard/RESULTS.md`.
