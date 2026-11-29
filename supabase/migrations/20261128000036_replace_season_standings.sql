-- Migration 0036 — writing a season's standings in one step
--
-- WRITES NOTHING WHEN APPLIED. It adds two columns and creates the function
-- the app calls after each import (and from /admin/standings); no standings
-- exist until then.
--
-- PROVISIONAL. Standings count official results where ACE's file has been
-- imported, and preliminary results otherwise (decided 2026-11-28). Each race
-- entry records which it came from, and a standings row that rests on any
-- preliminary race is marked provisional, so nothing presents a preliminary
-- total as final.
--
-- REPLACED WHOLE. Standings are computed, never edited: each recalculation
-- deletes the season's rows and writes the new set in one transaction, so a
-- racer who no longer appears (a corrected name, a removed entry) cannot
-- linger, and nobody ever reads half a recalculation.

alter table standing_entries add column if not exists publication import_kind;
alter table standings add column if not exists provisional boolean not null default false;

comment on column standing_entries.publication is
  'Which results this race''s points came from: official once ACE''s file is imported, else preliminary. See migration 0036.';
comment on column standings.provisional is
  'True while any race in this row is counted from preliminary results. See migration 0036.';

create or replace function replace_season_standings(p_season_id uuid, p_rows jsonb)
returns jsonb
language plpgsql
as $$
declare
  v_row        jsonb;
  v_id         uuid;
  v_standings  int := 0;
  v_entries    int := 0;
begin
  perform 1 from seasons where id = p_season_id for update;
  if not found then
    raise exception 'No season with id %', p_season_id;
  end if;

  -- standing_entries go with them (on delete cascade).
  delete from standings where season_id = p_season_id;

  for v_row in select * from jsonb_array_elements(p_rows)
  loop
    insert into standings (
      season_id, person_id, competitor_name, age_class, gender, is_open_class,
      total_points, starts, finishes, class_rank, elected_open_mid_season,
      provisional, updated_at
    )
    values (
      p_season_id,
      nullif(v_row->>'person_id', '')::uuid,
      v_row->>'competitor_name',
      v_row->>'age_class',
      (v_row->>'gender')::gender,
      (v_row->>'is_open_class')::boolean,
      (v_row->>'total_points')::int,
      (v_row->>'starts')::int,
      (v_row->>'finishes')::int,
      v_row->>'class_rank',
      (v_row->>'elected_open_mid_season')::boolean,
      (v_row->>'provisional')::boolean,
      now()
    )
    returning id into v_id;
    v_standings := v_standings + 1;

    insert into standing_entries (
      standing_id, race_id, class_points, class_rank, open_class_points,
      open_class_rank, result, counted, publication
    )
    select
      v_id, e.race_id, e.class_points, e.class_rank, e.open_class_points,
      e.open_class_rank, e.result, e.counted, e.publication
    from jsonb_to_recordset(v_row->'entries') as e(
      race_id           uuid,
      class_points      int,
      class_rank        int,
      open_class_points int,
      open_class_rank   int,
      result            text,
      counted           boolean,
      publication       import_kind
    );
    v_entries := v_entries + (select count(*) from jsonb_array_elements(v_row->'entries'));
  end loop;

  return jsonb_build_object('standings', v_standings, 'entries', v_entries);
end;
$$;

comment on function replace_season_standings(uuid, jsonb) is
  'Replaces a season''s standings and their race entries in one transaction. Called by the app after imports. See migration 0036.';

revoke all on function replace_season_standings(uuid, jsonb) from public, anon, authenticated;
grant execute on function replace_season_standings(uuid, jsonb) to service_role;
