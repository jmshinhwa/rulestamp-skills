---
name: stripe-webhook-guard
description: Finds Stripe webhook code that can fake or lose money — no or fail-open signature check, parsed body passed to verification, 4xx for unhandled event types, event names Stripe never sends, duplicate deliveries that create twice, hard-coded whsec_/sk_ keys. Use when writing, reviewing or debugging a Stripe webhook, "paid but plan not updated", or before shipping checkout.
license: MIT
metadata:
  author: Rulestamp
  version: "1.0.0"
---

# Stripe Webhook Guard

A webhook is where your app decides that someone paid. If it trusts an unsigned request, answers errors to events it ignores, or creates an order every time Stripe retries, money and access drift apart quietly. This skill points at those spots; you open each one and decide.

Why it exists: "Stripe took the money but the plan stayed free" and "the customer got two orders" are the classic webhook failures, and most of their causes are visible in the handler file before anything runs.

## When to use
- You are writing or changing a Stripe webhook route (Next.js route handler, Express, Fastify, SvelteKit, Remix, Django, Flask, FastAPI, Supabase/Deno functions).
- Someone reports: paid but not upgraded, double orders, duplicate emails, "webhook failing" emails from Stripe, endpoint disabled.
- Before you ship anything that touches checkout.

## Steps
1. Run the scanner from the repo root:
   `node <this-skill-dir>/scripts/scan.mjs .`
   (`--json` for machine output, `--include-tests` to also scan test files.) Exit 1 means at least one HIGH.
2. Open every HIGH and MED line yourself. Read the whole handler, not just the line. Decide: real, or false alarm (see "Judge each finding").
3. Fix the real ones with the smallest change. Re-run the scanner. Then send a test event (`stripe trigger checkout.session.completed` with the Stripe CLI, or a test payment) and read the delivery result in the Stripe dashboard.
4. Report what you fixed and what you judged as not a problem, with one line of reason each.

## What the scanner checks
| id | what it looks for | why it bites |
|---|---|---|
| SW1-no-signature-check | handler switches on Stripe event types, but the repo never calls `constructEvent` / `construct_event` | anyone can POST `{"type":"checkout.session.completed"}` and get the product |
| SW1-unverified-event | `const event = req.body` (or `request.json()`) in a handler | same as above, even if verification exists elsewhere |
| SW1-fail-open | verification runs only `if (secret)`, and the `else` branch reads the request body | a missing env var on one deploy turns verification off with no error |
| SW2-parsed-body | `JSON.stringify(req.body)`, `await req.json()`, global `express.json()` or Next.js pages API without `bodyParser: false` before verification | the bytes differ from what Stripe signed, so verification fails on every real event (or someone "fixes" it by removing the check) |
| SW3-no-dedupe | handler creates rows / sends mail / increments, and nothing stores or checks `event.id` | Stripe can deliver the same event more than once; you get two orders or two receipts |
| SW4-hardcoded-secret | `whsec_…`, `sk_live_…`, `rk_live_…` (HIGH) or `sk_test_…` (MED) string literals | committed secrets leak with the repo; rotate them |
| SW4-literal-secret | a string literal passed as the webhook secret argument | the real secret will end up pasted into code |
| SW5-unhandled-type-non-2xx | `default:` branch returns 4xx/5xx or throws | Stripe retries the event for days and can disable the endpoint, which then drops the events you do handle |
| SW5-early-4xx | returns 4xx after verification but before checking `event.type` (e.g. "no metadata") | every other event type sent to this endpoint fails and is retried |
| SW9-unknown-event-type | `customer.subscription.past_due`, `…unpaid` and other names Stripe does not send | the branch never runs; status changes arrive as `customer.subscription.updated` |
| SW7-completed-not-paid (LOW) | `checkout.session.completed` handled without `payment_status` and without `async_payment_succeeded`, and no card-only `payment_method_types` list | with delayed methods (bank debits, vouchers) the session completes before money arrives |
| SW8-slow-before-2xx (LOW) | email / AI / fetch awaited inside the handler | slow responses time out and get retried; queue long work |

## Judge each finding
- SW3 is a false alarm when every write is "set state" (update/upsert keyed on the Stripe id) or the side effect has its own ledger (e.g. an `unsent` flag). It is real when the handler inserts a new row, sends a message, adds credits, or calls an outside API that is not idempotent.
- SW7 only matters if delayed payment methods can be enabled for this account. Check `payment_method_types` and the Dashboard payment methods.
- SW5 with an allow-list (`relevantEvents.has(event.type)`) is reported LOW: it only bites if a listed type has no `case`.
- SW2 on `req.body` is fine when that route is mounted with `express.raw({ type: 'application/json' })` before any JSON parser. Confirm the order of `app.use` lines.
- A literal in a tutorial or example folder is still worth a line in your report, not a fix.

## Don't
- Don't "fix" a signature failure by removing verification.
- Don't move fulfilment to the success page (people close tabs, and reloads repeat it). Keep that page read-only.
- Don't paste key values into chat, logs or commits. The scanner masks them; keep it that way.
- Don't trust the scanner's silence: it reads code patterns, it does not run your app. Send one test event before you call it done.

## Measured (2026-12-20)
Final rules on a holdout set of 22 public Stripe repos it had not seen (GitHub topic `stripe` + sveltekit/remix/nuxt/fastapi/flask/nestjs, top by stars; 8 contained a webhook handler): 21 HIGH/MED findings, 21 judged real by reading the code (3 committed `whsec_` secrets copied into 4 files, 2 committed test keys, 1 fail-open verification, 1 handler that throws on unhandled types, 2 handlers that create or email on every redelivery), in 6 of the 22 repos. Recall on the holdout was not measured. Details: `bench/stripe-webhook-guard/RESULTS.md`.
