# stripe-webhook-guard — measured results

Date: 2026-12-20 (UTC). Scanner: `skills/stripe-webhook-guard/scripts/scan.mjs` (final version in this repo). Node v20.19.6, Linux.

## How the repos were chosen (reproducible rule)
- **Dev set, 33 repos** — GitHub search, sorted by stars, on 2026-12-20: top 20 of `topic:stripe topic:nextjs`, top 8 of `topic:stripe topic:express`, plus `topic:stripe` with `django` / `fastapi` (apps only, libraries skipped). Depth-1 clones of the default branch.
- **Holdout set, 22 repos** — same search with `topic:stripe` + `sveltekit`, `remix`, `nuxt`, `fastapi`, `flask`, `nestjs`, top 6 each, minus repos already in the dev set. These were cloned **after** the rules were final and were not used to write any rule.
- Third-party repos are masked as `gh:<first 8 hex of sha256(repo URL)>`. Names and commit SHAs are kept privately so no project is publicly named as vulnerable. Nothing was reported to, posted on, or opened against these repos.

## Holdout set (the honest number)
22 repos · 8 contain a Stripe webhook handler · scan time 4.6 s total.

| rule | sev | hits | judged real after reading the code |
|---|---|---|---|
| SW4-hardcoded-secret (`whsec_`) | HIGH | 12 lines | 12 — 3 distinct webhook secrets, each copied into 4 service config files (1 repo) |
| SW1-fail-open | HIGH | 1 | 1 — `if (STRIPE_WEBHOOK_SECRET) { verify } else { read type from the form body }` |
| SW5-unhandled-type-non-2xx | HIGH | 1 | 1 — `default: throw Error(...)` → 500 for every event it does not list |
| SW4-hardcoded-secret (`sk_test_`) | MED | 5 lines | 5 — 2 distinct test keys (one copied into 4 files) |
| SW3-no-dedupe | MED | 2 | 2 — one sends a "subscription success" email per delivery, one `create`s a subscription row per delivery |
| SW7-completed-not-paid | LOW | 3 | informational, not judged as bugs |

**HIGH + MED: 21 hits, 21 judged real (precision 21/21), in 6 of 22 repos.** Distinct problems: 9.
Recall was **not measured** on the holdout (we did not hand-audit every handler for misses).

| mask | handler files | HIGH | MED | LOW |
|---|---|---|---|---|
| gh:0cf905f6 | 1 | 12 | 4 | 0 |
| gh:9882d1dc | 1 | 1 | 0 | 1 |
| gh:cd2ad12e | 1 | 1 | 0 | 0 |
| gh:b27681a0 | 1 | 0 | 1 | 0 |
| gh:910ee2d6 | 1 | 0 | 0 | 1 |
| gh:9b1bf785 | 0 | 0 | 1 | 0 |
| gh:e970bcea | 1 | 0 | 1 | 1 |
| gh:3f575a15, gh:7c1ef8f6 | 1 each | 0 | 0 | 0 |
| 13 other repos | 0 | 0 | 0 | 0 |

## Dev set (rules were written and tuned here — read with that in mind)
33 repos · 19 contain a handler (22 handler files) · scan time 15.7 s total.

**First version (v0)** — 28 HIGH/MED hits, 13 judged real (46%):
- SW3-no-dedupe 12 hits → 4 real. The 8 false alarms were handlers whose writes only *set state* (update keyed on the Stripe id), print-only demo handlers, and one that already keeps an "unsent email" ledger.
- SW7-completed-not-paid 6 hits → 0 real today (card-only checkouts, or a no-op handler).
- SW5 2 hits → 1 real; the false one sits behind an allow-list `relevantEvents.has(event.type)`.
- SW4 8 hits → 8 real.
- Found by reading, missed by v0: a fail-open verification (`if webhook_secret: … else: trust body`), an early `400` for every event without metadata, and two handlers for event names Stripe never sends (`customer.subscription.past_due`, `customer.subscription.unpaid`).

**Changes after reading** (each one is a reason, not a score tweak): SW3 now needs a non-idempotent effect (insert / send / increment / capture) in the handler or its folder; SW7 is LOW and silent when `payment_method_types` lists only instant methods; SW5 behind an allow-list is LOW; new rules SW1-fail-open, SW5-early-4xx, SW9-unknown-event-type.

**Final version on the dev set** — 17 HIGH/MED hits, 17 judged real:
| rule | sev | hits | real |
|---|---|---|---|
| SW1-fail-open | HIGH | 1 | 1 |
| SW5-unhandled-type-non-2xx | HIGH | 1 | 1 (also sends a second response after the 400) |
| SW3-no-dedupe | MED | 4 | 4 (duplicate receipt email · duplicate trial email · duplicate order + address rows · duplicate analytics event) |
| SW4-hardcoded-secret (`sk_test_`) | MED | 7 | 7 |
| SW4-literal-secret | MED | 1 | 1 (placeholder literal that must be replaced in code) |
| SW5-early-4xx | MED | 1 | 1 |
| SW9-unknown-event-type | MED | 2 | 2 |
| LOW (SW5 behind allow-list, SW7 ×3, SW8) | LOW | 5 | informational |

## Seeded self-test
`node bench/stripe-webhook-guard/selftest.mjs` writes 7 small handlers to a temp dir (one clean, six each with one planted problem) and checks the right rule fires and the clean one stays silent. Result 2026-12-20: 7/7 pass. Secret-looking strings are built at runtime so this repo contains none.

## Reproduce
```
node skills/stripe-webhook-guard/scripts/scan.mjs <cloned-repo> --json
node bench/stripe-webhook-guard/selftest.mjs
```
