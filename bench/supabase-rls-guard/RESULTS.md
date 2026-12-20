# supabase-rls-guard — measured results

Date: 2026-12-20 (UTC). Scanner: `skills/supabase-rls-guard/scripts/scan.mjs` (final version). Node v20.19.6.
Third-party repos are masked as `gh:<first 8 hex of sha256(repo URL)>`; names and commit SHAs are kept privately so no project is publicly named as exposed. Nothing was reported to, posted on, or opened against these repos.

## Sets
- **Dev set, 12 repos** — the most-starred GitHub repos under `topic:supabase` (apps, not Supabase's own libraries) that have a `supabase/migrations` folder, on 2026-12-20. 1,513 SQL files, 577 tables in exposed schemas, 785 policies. Rules were written and fixed here.
- **Holdout, 16 repos** — GitHub code search (`"enable row level security" path:supabase/migrations` and `"create table" path:supabase/migrations`, 152 unique repos), minus the dev set, shuffled with seed 1221, first 16. Detection rules were frozen before these were cloned (one later change only fixed which line number is printed). 220 SQL files, 141 tables, 281 policies. Scan time 13.6 s total.

## Holdout (the honest number)
| rule | sev | hits | judged real by reading the SQL |
|---|---|---|---|
| SR1-table-without-rls | HIGH | 6 | 6 — five lookup tables (countries … subcategories) and one relay-config table, all writable through the anon key |
| SR2-policy-true-write | HIGH | 8 | 5 — `update … using (true)` on sessions / devices (no `TO`, or `to anon`), and insert/update/delete `(true)` for all on a contractors table. False: 3 INSERT-only policies that are deliberate public submissions (guest session creation, device self-registration, a public request form) |
| SR3-secret-key-literal | HIGH | 2 | 0 — both are placeholders in `.env.example` files (`sb_secret_dum…`, `sb_secret_xxx…`) |
| SR5-definer-no-search-path | MED | 34 | pattern present in all 34 (same class as Supabase's Security Advisor warning); practical impact not judged one by one |
| SR4-view-no-security-invoker | MED | 5 | pattern present; impact not judged one by one |
| SR2-policy-public-read (personal-data table names) / SR2-…-auth | MED | 3 / 1 | not judged |

**HIGH: 16 hits, 11 judged real (69%), in 4 of 16 projects.** Recall not measured.
Known false-alarm classes (left to the agent's judgment in SKILL.md, not patched after seeing the holdout): INSERT-only `(true)` used for public submissions; placeholder keys in `*.example` env files.

| mask | HIGH | MED | LOW |
|---|---|---|---|
| gh:13a8a4de | 5 | 0 | 18 |
| gh:d2c3dc7a | 3 | 4 | 9 |
| gh:f0d09dc9 | 3 | 2 | 3 |
| gh:de4ea132 | 2 | 1 | 0 |
| gh:60a74784 | 1 | 0 | 0 |
| gh:c16de423 | 1 | 0 | 10 |
| gh:1145af53 | 1 | 7 | 22 |
| gh:9c30e40d · gh:a8140d98 · gh:9d9ecc5b · gh:e9c0825a | 0 | 12 · 14 · 2 · 1 | — |
| 5 other repos | 0 | 0 | — |

## History replay (does it catch what projects later fixed themselves?)
- **gh:f6110a78** (one of the dev-set projects): migrations replayed only up to the one before its own `security_hardening` migration (71 files). The scanner reports 10 HIGH: 9 tables without RLS and one ALL policy named for the service role, with `USING (true) WITH CHECK (true)` and no `TO` clause. The project's own later migrations fixed **all 10** (9 in that hardening migration, which says it fixes the issues flagged by Supabase's security advisor; 1 in a later lockdown migration). Its own comment calls the policy one that defeats RLS. On today's migrations the scanner reports 0 HIGH for this project.
- **gh:286776df**: replayed up to migration 016, the scanner flags an INSERT policy named for the service role, `WITH CHECK (true)` with no `TO` clause — open to anon. The project dropped that policy in later migrations; today it reports 0 HIGH.

## Dev set (rules were tuned here — read with that in mind)
**v0** (first run): 124 HIGH. Most were parser blind spots, each fixed for a reason:
- `DROP POLICY` was not tracked → policies already removed by later migrations were still reported (this hid the two history cases above as "current").
- Sub-folders of `migrations/` (e.g. `old_migrations/`, `drafts/`) are not applied by the Supabase CLI but were replayed.
- A SQLite migration folder and CI / fixture / experiment SQL were read as Postgres migrations.
- RLS enabled inside `DO $$ … execute format('alter table public.%I enable row level security', t) …` loops was not seen (47 false HIGH in one repo).
- Schemas exposed through `[api] schemas` in `config.toml` were ignored (one repo exposes 15 schemas).
- The same policy defined in `supabase/schemas/` and in migrations was counted twice; functions redefined later were counted per definition.
- Test-file and local-demo service keys were reported HIGH.
- `to authenticated using (true)` is a tenancy choice (one-team CRMs), now MED instead of HIGH.

**Final, dev set**: 4 HIGH — 3 real (`conversations` ALL `(true)` for public, `users` UPDATE `(true)` to anon, `devices` UPDATE `(true)` for public, all in one project) and 1 deliberate (a public "gist" table where anyone may insert playground shares). MED: 32 SR2-auth (28 in one team-CRM by design; 4 real insert-for-anyone-signed-in on user-owned tables), 35 SR5, 9 SR4, 2 public-read on personal-data tables.

## Seeded self-test
`node bench/supabase-rls-guard/selftest.mjs` — a clean project (RLS enabled in a `DO` loop, `security_invoker` view, pinned SECURITY DEFINER) must produce no HIGH/MED; a planted project must trigger SR1, SR2 (service-named policy without `TO`), SR3, SR4, SR5. Result 2026-12-20: 6/6 pass.

## Reproduce
```
node skills/supabase-rls-guard/scripts/scan.mjs <cloned-repo> --json
node bench/supabase-rls-guard/selftest.mjs
```
