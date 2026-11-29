-- Migration 0034 — importing a race's preliminary results in one step
--
-- WRITES NOTHING WHEN APPLIED. It creates the function /admin/results calls;
-- no results exist until an officer imports a race.
--
-- WHY A FUNCTION. An import is several writes: record the payload, replace the
-- race's preliminary rows, move the race to `preliminary`. supabase-js cannot
-- put those in one transaction, and a half-finished import is worse than none
-- — the race would show some racers, or the old rows alongside the new. Inside
-- one function they commit together or not at all.
--
-- REPLACE, NOT MERGE. A re-import deletes every preliminary row for the race
-- and writes the new set. Live-timing corrects itself between runs and after
-- protests; a racer who is no longer in the file must not linger from the
-- earlier import. Official rows (status = 'official') are never touched.
--
-- REFUSES AN OFFICIAL RACE. Once the official results are in, a preliminary
-- import would move nothing the public sees, and the app refuses it first —
-- this is the backstop.

create or replace function import_preliminary_results(
  p_race_id        uuid,
  p_raw_payload    text,
  p_parsed         jsonb,
  p_parser_version text,
  p_imported_by    uuid,
  p_rows           jsonb
)
returns jsonb
language plpgsql
as $$
declare
  v_status    race_status;
  v_import_id uuid;
  v_rows      int;
begin
  select status into v_status from races where id = p_race_id for update;
  if not found then
    raise exception 'No race with id %', p_race_id;
  end if;
  if v_status = 'official' then
    raise exception 'This race already has official results; a preliminary import would not change anything.';
  end if;
  if v_status = 'canceled' then
    raise exception 'This race is canceled.';
  end if;

  insert into race_imports (race_id, kind, format, raw_payload, parsed, parser_version, imported_by)
  values (p_race_id, 'preliminary', 'live_timing', p_raw_payload, p_parsed, p_parser_version, p_imported_by)
  returning id into v_import_id;

  delete from results where race_id = p_race_id and status = 'preliminary';

  insert into results (
    race_id, import_id, person_id, competitor_name, bib,
    gender, age_class, is_open_class,
    run1, run2, total_seconds, total_display,
    class_rank, race_points, class_points,
    open_rank, open_race_points, open_class_points,
    status
  )
  select
    p_race_id, v_import_id, r.person_id, r.competitor_name, r.bib,
    r.gender, r.age_class, r.is_open_class,
    r.run1, r.run2, r.total_seconds, r.total_display,
    r.class_rank, r.race_points, r.class_points,
    r.open_rank, r.open_race_points, r.open_class_points,
    'preliminary'
  from jsonb_to_recordset(p_rows) as r(
    person_id         uuid,
    competitor_name   text,
    bib               int,
    gender            gender,
    age_class         text,
    is_open_class     boolean,
    run1              text,
    run2              text,
    total_seconds     numeric,
    total_display     text,
    class_rank        int,
    race_points       numeric,
    class_points      int,
    open_rank         int,
    open_race_points  numeric,
    open_class_points int
  );
  get diagnostics v_rows = row_count;

  update races
     set status = 'preliminary', updated_at = now()
   where id = p_race_id and status = 'scheduled';

  return jsonb_build_object('import_id', v_import_id, 'rows', v_rows);
end;
$$;

comment on function import_preliminary_results(uuid, text, jsonb, text, uuid, jsonb) is
  'Replaces a race''s preliminary results in one transaction. Called by /admin/results. See migration 0034.';

-- Only the app's server (service role) calls this.
revoke all on function import_preliminary_results(uuid, text, jsonb, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function import_preliminary_results(uuid, text, jsonb, text, uuid, jsonb) to service_role;
