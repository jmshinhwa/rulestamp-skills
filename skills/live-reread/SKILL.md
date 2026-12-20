---
name: live-reread
description: After a deploy, publish, post or upload, re-reads the live result from the outside like a visitor (browser headers, redirects followed) and checks it is what you meant to ship — status, soft-404, noindex, canonical, empty-without-JS, expected text present, old text gone; or every URL in a sitemap. Use before you say "deployed", "live", "published" or "fixed in prod".
license: MIT
metadata:
  author: Rulestamp
  version: "1.0.0"
---

# Live Re-read

"Deployed" in your terminal is a claim about your side. The visitor's side can differ: a cached old page, a redirect to the home page, a 200 page that says "not found", a `noindex` left from staging, a CDN that blocks scripts. Our own records hold both kinds of miss: a database that said "published" for posts the platform had already removed, and a live check that reported our site as broken because the CDN answered 403 to Python's default User-Agent while every browser got 200. This skill reads the result the way a visitor does, and compares it with what you meant to ship.

## When to use
- Right after a deploy, a publish, a CMS edit, a DNS/CDN change, a listing or post you made through an API.
- Before you write "live", "deployed", "published", "fixed in production".
- After a big site change: run it over the sitemap.

## Steps
1. Pick one phrase that exists **only** in your change (a new price, a new heading, a new date). That is your proof.
2. Run: `node <this-skill-dir>/scripts/reread.mjs <live-url> --expect "<that phrase>" [--absent "<old phrase>"]`
3. Whole site: `node <this-skill-dir>/scripts/reread.mjs --sitemap https://<site>/sitemap.xml`
4. Report what the script printed (status, final URL, cache header) — not what your deploy tool said.
5. HIGH = a visitor sees something wrong. Fix it, then re-run. If the expected text is missing, check cache (the `cache=`/`age=` fields), the URL, and whether the deploy actually finished.

## What the script checks
| id | what | severity |
|---|---|---|
| L1-status / L1-unreachable | 4xx/5xx or no answer for a visitor | HIGH |
| L3-soft-404 | HTTP 200, but the title/body says "not found" | HIGH |
| L8-expected-missing | your `--expect` text is not on the live page | HIGH |
| L9-old-still-live | your `--absent` text is still there | HIGH |
| L2-redirected | the page ends somewhere else | MED |
| L4-noindex | `noindex` meta or `X-Robots-Tag` (MED when listed in the sitemap) | LOW/MED |
| L5-canonical-elsewhere | canonical points to another URL | MED |
| L6-near-empty | < 200 characters of text without JavaScript (crawlers, link previews, AI search see an empty shell) | MED |
| L7-no-title | no `<title>` | LOW |
Uses a normal browser User-Agent and `cache-control: no-cache`, follows redirects, 6 requests at a time. Exit `0` clean · `1` HIGH · `2` usage. `--json` for full results.

## Judge each finding
- A 404 for a page you **deleted** is correct — check that nothing still links to it.
- `noindex` on a thank-you, account or sample page is often intended. In the sitemap, it is a contradiction: remove one of the two.
- "Expected text missing" right after a deploy can be cache: wait for the CDN TTL or purge, then re-run. Don't call it live until it passes.

## Don't
- Don't check your own deploy with the same tool that did the deploy and call it verified.
- Don't trust `curl` with a script User-Agent as the visitor's view; some CDNs treat it differently.
- Don't re-read social posts by scraping behind a login — use the platform's own public page or API.

## Measured (bench/live-reread/RESULTS.md, 2026-12-20)
- Our own two sites: 260 + 27 sitemap URLs re-read as a visitor — all 200, 0 soft-404 / noindex / empty shells. The whole sitemap of our main site: 4.8 s.
- Same moment, same homepage: Python's default `urllib` User-Agent → **403**; browser, curl and empty User-Agent → 200. A naive script check would have reported the live site as down.
- Deleted-page probe on both domains → real 404 (no soft-404). A seeded `--expect` phrase that was not deployed → HIGH L8 as intended.
