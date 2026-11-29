-- Migration 0040 — an account nobody can change by accident
--
-- A locked account cannot have its role changed or be removed: not by another admin on
-- /admin/officers, not by SQL, not by deleting the sign-in account. Off for everyone until
-- it is turned on here in the SQL editor. The app can read it and cannot change it.
--
-- TO TAKE IT OFF, deliberately, for a handover or if that mailbox is compromised:
--
--   update app_users a set locked = false
--   from auth.users u where u.id = a.user_id and u.email = '<their address>';
--
-- As its own statement, first. Unlocking and changing in one statement is refused.
--
-- Safe to run after migrations 0001-0039, and safe to re-run.

begin;

alter table public.app_users add column if not exists locked boolean not null default false;
comment on column public.app_users.locked is
  'True means this role cannot be changed or removed until it is set false in the SQL '
  'editor. See migration 0040.';

create or replace function public.app_users_respect_lock()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.locked then
    raise exception 'This account is locked, so it cannot be changed or removed. See RUNBOOK.md.';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists app_users_respect_lock on public.app_users;
create trigger app_users_respect_lock
  before update of role, user_id or delete on public.app_users
  for each row execute function public.app_users_respect_lock();

revoke all on function public.app_users_respect_lock() from public, anon, authenticated, service_role;

do $$
begin
  if has_column_privilege('service_role', 'public.app_users', 'locked', 'update') then
    raise exception 'The app can change the lock, and must not be able to.';
  end if;
end;
$$;

commit;

-- Should show every account, none locked.
select role, locked, count(*) from public.app_users group by role, locked order by role;
