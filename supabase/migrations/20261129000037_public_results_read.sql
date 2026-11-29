-- Migration 0037 — what the public may read
--
-- The public results pages read with the publishable key and no session, i.e.
-- as `anon`. Until now `anon` could read nothing at all. This grants exactly the
-- columns those pages show, and nothing else, so a mistake in a page cannot
-- expose a phone number: the database will not return one.
--
-- COLUMN GRANTS, NOT TABLE GRANTS. Row level security decides which ROWS; it
-- cannot hide a column. `races.notes` is officer working, `results.person_id`
-- and `standings.person_id` tie a name to a member record, and none of them is
-- needed to show a result. `select *` as anon therefore FAILS, deliberately.
--
-- NOT GRANTED: people, race_imports, result_overrides, messages and everything
-- else. The check at the end fails the migration if any of that is readable.

grant usage on schema public to anon;

grant select (id, name, year, best_n, active) on seasons to anon;

grant select (
  id, season_id, name, slug, date, venue, discipline, run_count, status,
  series, series_order, counts_toward_standings
) on races to anon;

grant select (
  id, race_id, competitor_name, gender, age_class, is_open_class,
  run1, run2, total_seconds, total_display,
  class_rank, race_points, class_points,
  open_rank, open_race_points, open_class_points,
  status
) on results to anon;

grant select (
  id, season_id, competitor_name, age_class, gender, is_open_class,
  total_points, starts, finishes, class_rank, elected_open_mid_season,
  provisional, updated_at
) on standings to anon;

grant select (
  id, standing_id, race_id, class_points, class_rank, open_class_points,
  open_class_rank, result, counted, publication
) on standing_entries to anon;

drop policy if exists public_read on seasons;
create policy public_read on seasons for select to anon using (true);
drop policy if exists public_read on races;
create policy public_read on races for select to anon using (true);
drop policy if exists public_read on results;
create policy public_read on results for select to anon using (true);
drop policy if exists public_read on standings;
create policy public_read on standings for select to anon using (true);
drop policy if exists public_read on standing_entries;
create policy public_read on standing_entries for select to anon using (true);

-- Fails the whole migration rather than leaving a hole.
do $$
declare
  t record;
begin
  if has_column_privilege('anon', 'races', 'notes', 'select')
     or has_column_privilege('anon', 'results', 'person_id', 'select')
     or has_column_privilege('anon', 'standings', 'person_id', 'select') then
    raise exception 'anon can read a column it must not (notes or person_id).';
  end if;

  for t in
    select c.oid, c.relname
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind in ('r', 'v', 'm', 'p')
       and c.relname not in ('seasons', 'races', 'results', 'standings', 'standing_entries')
  loop
    if has_any_column_privilege('anon', t.oid, 'select') then
      raise exception 'anon can read %, which is not a public table.', t.relname;
    end if;
  end loop;

  for t in
    select c.oid, c.relname
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p')
  loop
    if has_table_privilege('anon', t.oid, 'insert')
       or has_table_privilege('anon', t.oid, 'update')
       or has_table_privilege('anon', t.oid, 'delete') then
      raise exception 'anon can write to %.', t.relname;
    end if;
  end loop;
end $$;
