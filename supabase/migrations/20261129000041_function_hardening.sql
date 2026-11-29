-- Migration 0041 — two things Supabase's security advisor lists
--
-- 1. Four functions say which schema they work in, instead of taking it from whoever calls
--    them. None could be misused today: only the app's server may call them. What they do
--    is unchanged.
-- 2. rls_auto_enable() is Supabase's own: it switches row level security on for every new
--    table. Anybody could call it by name, though it only ever answered with an error. It
--    still runs by itself, because a trigger does not need the permission taken away here.
--
-- No deploy goes with this. Safe to run after migrations 0001-0040, and safe to re-run.

begin;

-- pg_temp last, or it would be searched first.
alter function public.set_updated_at() set search_path = public, pg_temp;
alter function public.import_preliminary_results(uuid, text, jsonb, text, uuid, jsonb)
  set search_path = public, pg_temp;
alter function public.import_official_results(uuid, text, jsonb, text, uuid, jsonb, jsonb)
  set search_path = public, pg_temp;
alter function public.replace_season_standings(uuid, jsonb) set search_path = public, pg_temp;

revoke all on function public.set_updated_at() from public, anon, authenticated;

-- Not on every Postgres: Supabase adds it.
do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke all on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end;
$$;

-- Fails the whole migration rather than leaving a hole: no function here is the public's.
do $$
declare
  f record;
begin
  for f in
    select p.oid, p.oid::regprocedure::text as name
      from pg_proc p where p.pronamespace = 'public'::regnamespace
       -- An extension's functions are not ours to lock.
       and not exists (
         select 1 from pg_depend d
          where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  loop
    if has_function_privilege('anon', f.oid, 'execute')
       or has_function_privilege('authenticated', f.oid, 'execute') then
      raise exception 'The public can call %.', f.name;
    end if;
    if exists (select 1 from pg_proc where oid = f.oid and proconfig is null) then
      raise exception '% has no search path.', f.name;
    end if;
  end loop;
end;
$$;

commit;

-- Should list no rows.
select p.oid::regprocedure as still_public
from pg_proc p
where p.pronamespace = 'public'::regnamespace
  and (has_function_privilege('anon', p.oid, 'execute')
       or has_function_privilege('authenticated', p.oid, 'execute'));
