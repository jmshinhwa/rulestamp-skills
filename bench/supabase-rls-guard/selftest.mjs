// Seeded self-test for supabase-rls-guard: one clean project and one project with a planted problem per rule.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const here = path.dirname(new URL(import.meta.url).pathname);
const scan = path.resolve(here, '../../skills/supabase-rls-guard/scripts/scan.mjs');
const clean = {
  'supabase/migrations/001_init.sql': `
create table public.notes (id uuid primary key, owner uuid not null, body text);
alter table public.notes enable row level security;
create policy "own notes" on public.notes for all to authenticated
  using ((select auth.uid()) = owner) with check ((select auth.uid()) = owner);
-- tables enabled in a loop, the way many projects do it
create table public.audit_log (id bigint primary key, msg text);
create table public.jobs (id bigint primary key);
do $$ declare t text; begin
  foreach t in array array['audit_log','jobs'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop; end $$;
create view public.my_notes with (security_invoker = true) as select * from public.notes;
create function public.touch() returns trigger language plpgsql security definer set search_path = '' as $$ begin return new; end $$;
`,
  'app/lib/supabase.ts': `export const url = process.env.NEXT_PUBLIC_SUPABASE_URL; export const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;`,
};
const planted = {
  'supabase/migrations/001_init.sql': `
create table public.profiles (id uuid primary key, email text);
create table public.orders (id bigint primary key, owner uuid);
alter table public.orders enable row level security;
create policy "Service role can write orders" on public.orders for insert with check (true);
create policy "anyone edits" on public.orders for update to anon using (true);
create view public.order_totals as select owner, count(*) from public.orders group by owner;
create function public.make_admin(u uuid) returns void language sql security definer as $$ update public.profiles set email = email where id = u $$;
`,
  'app/admin.ts': `const key = process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY;`,
};
const want = ['SR1-table-without-rls', 'SR2-policy-true-write', 'SR3-service-role-public-env', 'SR4-view-no-security-invoker', 'SR5-definer-no-search-path'];
function run(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'srg-'));
  for (const [r, b] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, r)), { recursive: true }); fs.writeFileSync(path.join(dir, r), b); }
  let out; try { out = execFileSync('node', [scan, dir, '--json']).toString(); } catch (e) { out = e.stdout.toString(); }
  fs.rmSync(dir, { recursive: true, force: true });
  return JSON.parse(out).findings.filter(f => f.sev !== 'LOW').map(f => f.id);
}
let fail = 0;
const c = run(clean);
console.log(`${c.length ? 'FAIL' : 'PASS'}  clean project (RLS in a DO loop, invoker view, pinned definer) -> ${c.join(', ') || '(none)'}`); if (c.length) fail++;
const p = run(planted);
for (const w of want) { const ok = p.includes(w); if (!ok) fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${w}`); }
console.log(fail ? `${fail} FAILED` : 'all seeded cases pass');
process.exit(fail ? 1 : 0);
