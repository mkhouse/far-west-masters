-- Migration 0038 — officers managed from /admin/officers
--
-- Until now officers were added by running SQL by hand. This moves the rules into the
-- database, so the screen cannot get around them and neither can two requests at once:
--
--   * nobody changes or removes their own access;
--   * the last admin cannot be demoted or removed, by the screen OR by SQL;
--   * whoever is acting must still be an admin at that moment, so two admins removing
--     each other at the same time cannot both succeed;
--   * an invitation lasts 7 days, and one made on the screen belongs to one account.
--
-- EVERY CHANGE IS RECORDED in app_user_changes, including one made here in the SQL
-- editor. It has no foreign keys and keeps names and addresses as text, so it outlives
-- the accounts it describes.
--
-- REMOVING SOMEONE deletes their app_users row and nothing else. Their account stays,
-- so messages.created_by still points at them and messages.sent_by still names them.
-- It also deletes any invitation still open for their address: otherwise the next page
-- they load would claim it and let them straight back in.
--
-- The app keeps working between applying this and deploying the code that uses it. The
-- one thing it cannot do meanwhile is claim an invitation, and none is outstanding.
--
-- Safe to run after migrations 0001-0037, and safe to re-run.

begin;

-- ---------------------------------------------------------------------------
-- The record
-- ---------------------------------------------------------------------------
create table if not exists public.app_user_changes (
  id            bigint generated always as identity primary key,
  at            timestamptz not null default clock_timestamp(),
  action        text not null check (
                  action in ('invited', 'invite_revoked', 'granted', 'role_changed', 'removed')),
  -- Who did it. Null means it was not done through the app.
  actor_id      uuid,
  actor_label   text not null,
  -- Who it was done to.
  subject_id    uuid,
  subject_label text not null,
  old_role      public.app_role,
  new_role      public.app_role,
  reason        text
);

create index if not exists app_user_changes_at on public.app_user_changes (at desc);

alter table public.app_user_changes enable row level security;
revoke all on public.app_user_changes from public, anon, authenticated, service_role;
grant select on public.app_user_changes to service_role;

comment on table public.app_user_changes is
  'Who was given, changed or removed access, by whom and when. Append-only: the app can '
  'read it and cannot write it. No foreign keys, so it survives deleted accounts.';

-- The account an invitation was made for. Deliberately not a foreign key: if that
-- account is deleted the invitation must become unclaimable, not claimable by anyone.
alter table public.app_user_invites add column if not exists account_id uuid;
comment on column public.app_user_invites.account_id is
  'The only account that may claim this invitation. Null when made by '
  'invite-officer.sql for an address with no account yet.';

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.officer_label(p_user uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') || ' (' || u.email || ')'
       from public.app_users a join public.people p on p.id = a.person_id
      where a.user_id = u.id),
    u.email
  )
  from auth.users u where u.id = p_user
$$;

-- One change to access at a time. Held until the transaction ends.
create or replace function public.officers_lock()
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  -- Stricter isolation would check a snapshot taken before the lock was granted.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Access changes must run at read committed.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(38, 1);
end;
$$;

-- Take the lock, then check the actor is an admin NOW, and say who is acting.
create or replace function public.officers_begin(p_actor uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.officers_lock();
  if p_actor is null or not exists (
    select 1 from public.app_users where user_id = p_actor and role = 'admin'
  ) then
    raise exception 'You no longer have admin access.';
  end if;
  perform pg_catalog.set_config('fwm.actor', p_actor::text, true);
end;
$$;

-- ---------------------------------------------------------------------------
-- Triggers: these hold however the change is made
-- ---------------------------------------------------------------------------
create or replace function public.app_users_keep_an_admin()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.role = 'admin' and (tg_op = 'DELETE' or new.role <> 'admin') then
    perform public.officers_lock();
    if not exists (
      select 1 from public.app_users where role = 'admin' and user_id <> old.user_id
    ) then
      raise exception 'The last admin cannot be removed or made a processor.';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists app_users_keep_an_admin on public.app_users;
create trigger app_users_keep_an_admin
  before update of role or delete on public.app_users
  for each row execute function public.app_users_keep_an_admin();

create or replace function public.app_users_record_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor   uuid := nullif(pg_catalog.current_setting('fwm.actor', true), '')::uuid;
  v_subject uuid := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
  v_person  uuid := case when tg_op = 'DELETE' then old.person_id else new.person_id end;
  v_email   text := (select email from auth.users where id = v_subject);
  v_name    text := (select nullif(trim(concat_ws(' ', first_name, last_name)), '')
                       from public.people where id = v_person);
begin
  if tg_op = 'UPDATE' and old.role = new.role then return null; end if;

  insert into public.app_user_changes
    (action, actor_id, actor_label, subject_id, subject_label, old_role, new_role)
  values (
    case tg_op when 'INSERT' then 'granted' when 'DELETE' then 'removed' else 'role_changed' end,
    v_actor,
    coalesce(public.officer_label(v_actor), 'Somebody outside the app'),
    v_subject,
    coalesce(v_name || ' (' || v_email || ')', v_email, v_name, 'deleted account'),
    case when tg_op <> 'INSERT' then old.role end,
    case when tg_op <> 'DELETE' then new.role end
  );
  return null;
end;
$$;

drop trigger if exists app_users_record_change on public.app_users;
create trigger app_users_record_change
  after insert or update of role or delete on public.app_users
  for each row execute function public.app_users_record_change();

-- ---------------------------------------------------------------------------
-- What the screen calls
-- ---------------------------------------------------------------------------
create or replace function public.list_officers()
returns table (
  user_id uuid, email text, role public.app_role, last_sign_in_at timestamptz,
  person_id uuid, first_name text, last_name text
)
language sql stable security definer set search_path = ''
as $$
  select a.user_id, u.email::text, a.role, u.last_sign_in_at, a.person_id, p.first_name, p.last_name
    from public.app_users a
    join auth.users u on u.id = a.user_id
    left join public.people p on p.id = a.person_id
   order by p.last_name nulls last, u.email
$$;

-- What already exists for an address, before an invitation is made for it.
create or replace function public.officer_account(p_email text)
returns table (user_id uuid, confirmed boolean, has_access boolean)
language sql stable security definer set search_path = ''
as $$
  select u.id, u.email_confirmed_at is not null,
         exists (select 1 from public.app_users a where a.user_id = u.id)
    from auth.users u
   where lower(u.email) = lower(trim(p_email))
$$;

create or replace function public.invite_officer(
  p_actor uuid, p_email text, p_role public.app_role, p_reason text, p_account_id uuid
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := lower(trim(p_email));
begin
  perform public.officers_begin(p_actor);

  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Say why they need access.';
  end if;
  if not exists (
    select 1 from auth.users
     where id = p_account_id and lower(email) = v_email and email_confirmed_at is not null
  ) then
    raise exception 'That account does not match the address.';
  end if;
  if exists (select 1 from public.app_users where user_id = p_account_id) then
    raise exception 'They already have access.';
  end if;

  -- Re-inviting starts the 7 days again, and reopens one claimed by somebody who has
  -- since been removed. What happened before is in app_user_changes.
  insert into public.app_user_invites (email, role, invited_by, note, account_id)
  values (v_email, p_role, p_actor, trim(p_reason), p_account_id)
  on conflict (email) do update
    set role = excluded.role, invited_by = excluded.invited_by, note = excluded.note,
        account_id = excluded.account_id, created_at = now(),
        claimed_at = null, claimed_user_id = null;

  insert into public.app_user_changes
    (action, actor_id, actor_label, subject_id, subject_label, new_role, reason)
  values ('invited', p_actor, public.officer_label(p_actor), p_account_id, v_email, p_role, trim(p_reason));
end;
$$;

-- Returns the account to delete: one made for the invitation and never used. Null
-- otherwise.
create or replace function public.revoke_officer_invite(p_actor uuid, p_email text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_email   text := lower(trim(p_email));
  v_account uuid;
  v_role    public.app_role;
begin
  perform public.officers_begin(p_actor);

  delete from public.app_user_invites
   where email = v_email and claimed_at is null
  returning account_id, role into v_account, v_role;
  if not found then
    raise exception 'That invitation is no longer open. They may have just signed in.';
  end if;

  insert into public.app_user_changes
    (action, actor_id, actor_label, subject_id, subject_label, old_role)
  values ('invite_revoked', p_actor, public.officer_label(p_actor), v_account, v_email, v_role);

  return (
    select u.id from auth.users u
     where u.id = v_account and u.last_sign_in_at is null
       and not exists (select 1 from public.app_users a where a.user_id = u.id)
  );
end;
$$;

create or replace function public.change_officer_role(
  p_actor uuid, p_user uuid, p_role public.app_role
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.officers_begin(p_actor);
  if p_user = p_actor then
    raise exception 'You cannot change your own role. Ask another admin.';
  end if;
  update public.app_users set role = p_role where user_id = p_user;
  if not found then raise exception 'They no longer have access.'; end if;
end;
$$;

create or replace function public.remove_officer(p_actor uuid, p_user uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.officers_begin(p_actor);
  if p_user = p_actor then
    raise exception 'You cannot remove your own access. Ask another admin.';
  end if;

  delete from public.app_users where user_id = p_user;
  if not found then raise exception 'They no longer have access.'; end if;

  -- Or the next page they load claims it and lets them back in.
  delete from public.app_user_invites i
   using auth.users u
   where u.id = p_user and i.email = lower(u.email) and i.claimed_at is null;
end;
$$;

-- Turn an invitation into access, or report the access already held. Null means no.
create or replace function public.claim_officer_invite(p_user uuid, p_person uuid)
returns public.app_role
language plpgsql security definer set search_path = ''
as $$
declare
  v_invite public.app_user_invites;
begin
  perform public.officers_lock();

  update public.app_user_invites i
     set claimed_at = now(), claimed_user_id = p_user
    from auth.users u
   where u.id = p_user
     and u.email_confirmed_at is not null
     and i.email = lower(u.email)
     and i.claimed_at is null
     and i.created_at > now() - interval '7 days'
     and (i.account_id is null or i.account_id = p_user)
  returning i.* into v_invite;

  if found then
    -- The invitation is the decision, so the admin who made it is who granted this.
    perform pg_catalog.set_config('fwm.actor', coalesce(v_invite.invited_by::text, ''), true);
    insert into public.app_users (user_id, role, person_id)
    values (p_user, v_invite.role, p_person)
    on conflict (user_id) do nothing;
  end if;

  -- Not only when found: two requests can arrive together on first sign-in, and the
  -- second must see what the first was given.
  return (select role from public.app_users where user_id = p_user);
end;
$$;

-- ---------------------------------------------------------------------------
-- The app may read access and change its own contact number. Everything else goes
-- through the functions above.
-- ---------------------------------------------------------------------------
revoke all on public.app_users from service_role;
grant select on public.app_users to service_role;
grant update (contact_phone) on public.app_users to service_role;

revoke all on public.app_user_invites from service_role;
grant select on public.app_user_invites to service_role;

revoke all on function
  public.officer_label(uuid), public.officers_lock(), public.officers_begin(uuid),
  public.app_users_keep_an_admin(), public.app_users_record_change(),
  public.list_officers(), public.officer_account(text),
  public.invite_officer(uuid, text, public.app_role, text, uuid),
  public.revoke_officer_invite(uuid, text),
  public.change_officer_role(uuid, uuid, public.app_role),
  public.remove_officer(uuid, uuid),
  public.claim_officer_invite(uuid, uuid)
from public, anon, authenticated, service_role;

grant execute on function
  public.list_officers(), public.officer_account(text),
  public.invite_officer(uuid, text, public.app_role, text, uuid),
  public.revoke_officer_invite(uuid, text),
  public.change_officer_role(uuid, uuid, public.app_role),
  public.remove_officer(uuid, uuid),
  public.claim_officer_invite(uuid, uuid)
to service_role;

-- Fails the whole migration rather than leaving a hole.
do $$
begin
  if has_table_privilege('service_role', 'public.app_users', 'insert')
     or has_table_privilege('service_role', 'public.app_users', 'delete')
     or has_column_privilege('service_role', 'public.app_users', 'role', 'update')
     or has_table_privilege('service_role', 'public.app_user_invites', 'insert')
     or has_table_privilege('service_role', 'public.app_user_changes', 'insert')
     or has_function_privilege('anon', 'public.remove_officer(uuid, uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.list_officers()', 'execute') then
    raise exception 'A role can do something migration 0038 meant to stop.';
  end if;
end;
$$;

commit;

-- Should list everyone who has access today, with at least one admin.
select email, role, last_sign_in_at from public.list_officers();
