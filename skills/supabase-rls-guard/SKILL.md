---
name: supabase-rls-guard
description: Replays Supabase SQL migrations and points at what the public anon key can reach — tables without row level security, (true) policies for anon/public, "service role" policies with no TO clause, views that bypass RLS, SECURITY DEFINER functions without search_path, service_role keys in browser env vars. Use when adding tables, writing policies, or reviewing a Supabase app.
license: MIT
metadata:
  author: Rulestamp
  version: "1.0.0"
---

# Supabase RLS Guard

In Supabase the browser talks to your database directly with the anon key. Row level security is the only thing between that key and every row. A table created without it, or a policy that says `using (true)`, is readable or writable by anyone who opens your site's network tab. AI-built apps add tables fast; this skill checks each one.

Why it exists: Supabase serves every table in an exposed schema through its API, and the anon key that reaches it ships inside your frontend. A table without RLS, or a `using (true)` write policy, is open to anyone who opens dev tools — and it is visible in the migration files before anyone runs the app.

## When to use
- After you (or an agent) add a table, a view, a function or a policy.
- Before launch, and when reviewing someone else's Supabase project.
- When a user reports seeing data that is not theirs, or writes that should have been blocked.

## Steps
1. From the project root run:
   `node <this-skill-dir>/scripts/scan.mjs .`
   It replays `supabase/migrations/*.sql` in file-name order (the way the Supabase CLI applies them; sub-folders are skipped), then other `.sql` (schema files), and reads app code and `.env*` files for key leaks. It reads `[api] schemas` from `supabase/config.toml` to know which schemas are exposed. `--sql-only` skips code; `--json` for machine output.
2. Open every HIGH and MED line. Decide whether it is real (see "Judge each finding").
3. Fix in a **new migration** (never edit an applied one): `alter table … enable row level security;` plus a policy scoped to the owner, `to service_role` on service-only policies, `with (security_invoker = true)` on views, `set search_path = ''` on SECURITY DEFINER functions.
4. Prove it: with the anon key (or a second test user), try to select and update a row you should not reach. It must fail. Supabase's Security Advisor in the dashboard is a good second opinion.

## What the scanner checks
| id | sev | what | why it bites |
|---|---|---|---|
| SR1-table-without-rls | HIGH | table in an exposed schema with no `enable row level security` (also when disabled again later, or enabled only through a `DO` loop it cannot see) | with Supabase's default grants, anon can read and write it through the API |
| SR2-policy-true-write | HIGH | INSERT/UPDATE/DELETE/ALL policy with `(true)` for `anon` or `public` (no `TO` clause means public) | any visitor can change any row. A policy *named* "service role …" without `TO service_role` is the common version: it opens the table to everyone, and the service role never needed it |
| SR2-policy-true-write-auth | MED | the same, but `to authenticated` | any signed-in user can change every row; fine only for one-team apps with sign-up closed |
| SR2-policy-public-read | MED/LOW | SELECT `(true)` for anon/public | MED when the table name suggests personal data (users, profiles, orders, messages…) |
| SR3-service-role-public-env · -in-client · -jwt-literal · secret-key-literal | HIGH | `NEXT_PUBLIC_/VITE_/EXPO_PUBLIC_/PUBLIC_…SERVICE_ROLE…`, service key in a `'use client'` file, a service_role JWT or `sb_secret_` literal in source | the service_role key bypasses all RLS; anything shipped to the browser is public |
| SR4-view-no-security-invoker · materialized-view-public | MED | view without `security_invoker = true`; materialized view in an exposed schema | views run as their owner and skip the underlying tables' RLS; materialized views have no RLS at all |
| SR5-definer-no-search-path | MED | SECURITY DEFINER function (last definition wins) without `set search_path` | runs with its owner's rights while resolving names through the caller's search_path |
| SR6-auth-uid-per-row | LOW | `auth.uid()` not wrapped as `(select auth.uid())` in a policy | evaluated per row; slow on big tables |

## Judge each finding
- SR1 is a false alarm when the table is revoked from anon and authenticated, lives in a schema the API does not expose, or RLS is enabled by dynamic SQL the scanner did not recognise. Check the Security Advisor or `select relrowsecurity from pg_class where relname = '…'`.
- SR2 INSERT-only `(true)` is often deliberate (public forms, anonymous submissions, guest sessions). It is real when the row has an owner, role, price or status column the inserter should not choose. UPDATE/DELETE/ALL with `(true)` for anon is almost never deliberate.
- SR2-auth on a team CRM where every user is a colleague is a design choice; it becomes real the day sign-up is open.
- SR3 values that are placeholders in `.env.example` (`sb_secret_xxx`, "dummy") are fine. The Supabase local-dev demo key (issuer `supabase-demo`) is public and is reported LOW.
- The scanner reads SQL text. It does not see grants or policies made in the dashboard, and it does not know your real exposed schemas if `config.toml` is missing. Confirm the important ones against the live project.

## Don't
- Don't "fix" an access error by adding `using (true)`.
- Don't give the browser the service_role key to get past RLS; move that write to a server route or an Edge Function.
- Don't edit applied migrations; add a new one.

## Measured (2026-12-20)
16 randomly picked public repos with `supabase/migrations` (rules frozen before they were cloned): 16 HIGH findings, 11 judged real by reading the SQL, in 4 of the 16 projects (lookup and config tables writable by anyone, "update any session/device/contractor" policies). History replay on one popular project: up to the migration before its own "security hardening" migration, the scanner flagged 10 HIGH items; the project's later migrations fixed all 10. Details: `bench/supabase-rls-guard/RESULTS.md`.
