# live-reread — measured 2026-12-20 (~21:10 UTC)

Script: `skills/live-reread/scripts/reread.mjs` v1.0.0 · Node 20.19. Only our own domains were read.

## 1. Whole-site re-read (our sites)
| sitemap | URLs | status | HIGH | MED | time |
|---|---|---|---|---|---|
| our main site (sitemap.xml) | 260 | 260 × 200 | 0 | 0 | 4.8 s |
| our second site (sitemap.xml) | 27 | 27 × 200 | 0 | 0 | — |
Nothing to fix today. (This is the check that matters after every big deploy: it found nothing because there was nothing.)

## 2. The User-Agent trap (why the script sends browser headers)
Same minute, our main site's homepage:
| client | HTTP |
|---|---|
| `Python-urllib/3.12` (Python default) | **403** |
| empty User-Agent | 200 |
| `curl/8.5.0` | 200 |
| browser User-Agent (this script) | 200 |
This is the same root cause as an incident in our own log (2026-12-10): a live check using Python's default User-Agent reported our pages as 403 and stopped a launch while every visitor got 200.

## 3. Seeded checks
- Deleted-page probe `/tools/this-page-was-deleted-1221/` on both domains → 404 (both answer a real 404 page) → L1-status HIGH, no soft-404. Correct.
- `--expect "Updated 2026-12-21"` on a live guide where that text was never deployed → **HIGH L8-expected-missing**; `--expect "Exit Cost Calculator"` (really on the page) → passes.
- `--absent "2 words" --absent "two words"` on the Lovable guide (a claim we corrected on 2026-12-21) → not present, passes.

## Not measured
Social posts (X/Threads/Pinterest/YouTube) — those need the platform's own API or public page; our records of "published" post URLs were too few in today's files to run a meaningful sample.
