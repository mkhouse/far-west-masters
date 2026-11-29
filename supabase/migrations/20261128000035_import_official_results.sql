-- Migration 0035 — importing a race's official (ACE) results in one step
--
-- WRITES NOTHING WHEN APPLIED. It adds one column and creates the function
-- /admin/results calls; no results exist until an officer imports a race.
--
-- THE COMPARISON IS KEPT. Each official import stores its comparison with the
-- preliminary import alongside it, in `race_imports.comparison` — see
-- migration/schema-design.md: "why did this result change?" should be
-- answerable months later. Null for a race that had no preliminary import.
--
-- PRELIMINARY ROWS ARE KEPT TOO. `results` holds both publications on purpose
-- (status 'preliminary' and 'official'), so the two can be diffed again later.
-- An official import replaces only the race's official rows.
--
-- RE-IMPORTING IS ALLOWED. ACE posts corrections; importing again replaces the
-- official rows, and the earlier import stays in `race_imports` as evidence.

alter table race_imports add column if not exists comparison jsonb;

comment on column race_imports.comparison is
  'Official imports only: what changed from the preliminary import, as reviewed before importing. See migration 0035.';

create or replace function import_official_results(
  p_race_id        uuid,
  p_raw_payload    text,
  p_parsed         jsonb,
  p_parser_version text,
  p_imported_by    uuid,
  p_comparison     jsonb,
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
  if v_status = 'canceled' then
    raise exception 'This race is canceled.';
  end if;

  insert into race_imports (race_id, kind, format, raw_payload, parsed, parser_version, imported_by, comparison)
  values (p_race_id, 'official', 'ace_html', p_raw_payload, p_parsed, p_parser_version, p_imported_by, p_comparison)
  returning id into v_import_id;

  delete from results where race_id = p_race_id and status = 'official';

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
    'official'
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

  update races set status = 'official', updated_at = now() where id = p_race_id;

  return jsonb_build_object('import_id', v_import_id, 'rows', v_rows);
end;
$$;

comment on function import_official_results(uuid, text, jsonb, text, uuid, jsonb, jsonb) is
  'Replaces a race''s official results in one transaction and records the comparison. Called by /admin/results. See migration 0035.';

revoke all on function import_official_results(uuid, text, jsonb, text, uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function import_official_results(uuid, text, jsonb, text, uuid, jsonb, jsonb) to service_role;
