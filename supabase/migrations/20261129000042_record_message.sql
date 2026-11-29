-- Migration 0042 — two identical sends at once
--
-- The app refused a message its sender had sent in the last ten minutes by looking for
-- one, then recording the new one. Two requests arriving together could both look before
-- either recorded, and everybody would get the text twice. This looks and records in one
-- step, one at a time for each sender.
--
-- APPLY BEFORE deploying the code that calls it, or every send will fail. The code already
-- running does not use it.
--
-- Safe to run after migrations 0001-0041, and safe to re-run.

begin;

-- Returns {"id", "duplicate"}: the new message, or the earlier one and nothing recorded.
create or replace function public.record_message(p_message jsonb, p_window_minutes int)
returns jsonb
language plpgsql set search_path = public, pg_temp
as $$
declare
  m          record;
  v_id       uuid;
begin
  -- Stricter isolation would look at a snapshot taken before the lock was granted.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Messages must be recorded at read committed.';
  end if;

  select * into m from jsonb_to_record(p_message) as x(
    body text, category message_category, purpose text, audience_kind text,
    audience_label text, group_id uuid, series text, audience jsonb,
    bypassed_consent_gate boolean, replies_monitored boolean, reply_notice text,
    reply_forward_to text, reply_forward_person_id uuid, status message_status,
    segments int, created_by uuid, sent_by text
  );
  if m.created_by is null or m.body is null then
    raise exception 'A message needs a sender and words.';
  end if;

  -- Held until this transaction ends.
  perform pg_advisory_xact_lock(42, hashtext(m.created_by::text));

  -- Compared as null-safe: two messages to no group are the same group.
  select id into v_id from messages
   where created_by = m.created_by
     and body = m.body
     and audience_kind is not distinct from m.audience_kind
     and group_id is not distinct from m.group_id
     and series is not distinct from m.series
     and audience is not distinct from m.audience
     and created_at >= now() - make_interval(mins => p_window_minutes)
   limit 1;
  if found then
    return jsonb_build_object('id', v_id, 'duplicate', true);
  end if;

  insert into messages (
    body, category, purpose, audience_kind, audience_label, group_id, series, audience,
    bypassed_consent_gate, replies_monitored, reply_notice, reply_forward_to,
    reply_forward_person_id, status, segments, created_by, sent_by
  ) values (
    m.body, m.category, m.purpose, m.audience_kind, m.audience_label, m.group_id, m.series,
    m.audience, m.bypassed_consent_gate, m.replies_monitored, m.reply_notice,
    m.reply_forward_to, m.reply_forward_person_id, m.status, m.segments, m.created_by, m.sent_by
  )
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'duplicate', false);
end;
$$;

comment on function public.record_message(jsonb, int) is
  'Records a message about to be sent, unless its sender recorded the same one to the same '
  'audience in the last few minutes. Called by the app before any text goes out.';

revoke all on function public.record_message(jsonb, int) from public, anon, authenticated;
grant execute on function public.record_message(jsonb, int) to service_role;

commit;
