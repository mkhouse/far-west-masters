-- Invite an officer by hand. A FALLBACK: normally use /admin/officers, which records who
-- invited whom and makes the account.
--
-- Use this when nobody can reach that page, for instance when no admin can sign in.
--
--   1. With public sign-up off, make the account first: Supabase, Authentication, Users,
--      Add user, Create new user. Any long random password (nobody uses it), and tick
--      Auto Confirm. Skip this if they have signed in before.
--   2. Edit the lines below IN THE SQL EDITOR, not in this file (the repository is
--      public), and run it.
--   3. Tell them to sign in with exactly that address, within 7 days.
--
-- Roles:
--   admin      season setup, race schedule, user management, everything below
--   processor  import and publish results, send messages
--   race_day   for officials: text the racers, on race days, and nothing else
--
-- Give `processor` unless someone genuinely needs to manage other people's access.
--
-- TO REVOKE: use the page, or delete the row while `claimed_at` is null. Once claimed,
-- the invitation is only a record: remove the person's `app_users` row instead, AND
-- delete any unclaimed invitation for their address, which would let them back in. The
-- page does both. The last admin cannot be removed.
--
-- Safe to re-run. Re-inviting restarts the 7 days, and reopens an invitation claimed by
-- somebody who has since been removed, but never one whose holder still has access.

-- ---------------------------------------------------------------------------
-- EDIT THIS LINE — the email they will sign in with, the role, and why
-- ---------------------------------------------------------------------------
with invitation as (
  select
    'officer@example.com'::text as email,
    'processor'::app_role       as role,
    'Why they need access'::text as note
)

-- `invited_by` is null here: the SQL editor runs as the database owner, not as a
-- signed-in person. The note is therefore the only record of why, so fill it in.
insert into app_user_invites (email, role, invited_by, note, account_id)
select lower(trim(i.email)), i.role, auth.uid(), i.note, u.id
from invitation i
left join auth.users u on lower(u.email) = lower(trim(i.email))
on conflict (email) do update
  set role = excluded.role,
      note = excluded.note,
      invited_by = excluded.invited_by,
      account_id = excluded.account_id,
      created_at = now(),
      claimed_at = null,
      claimed_user_id = null
  where app_user_invites.claimed_at is null
     or not exists (
       select 1 from app_users a where a.user_id = app_user_invites.claimed_user_id
     );

-- Outstanding invitations: anyone who could walk in but has not yet.
select email, role, created_at, created_at <= now() - interval '7 days' as expired, note,
       account_id is null as no_account_yet
from app_user_invites
where claimed_at is null
order by created_at;

-- Everyone who actually has access today.
select
  u.email,
  a.role,
  case
    when a.person_id is null then 'NOT LINKED — member record has a different email'
    else p.first_name || ' ' || p.last_name
  end as member,
  u.last_sign_in_at
from app_users a
  join auth.users u on u.id = a.user_id
  left join people p on p.id = a.person_id
order by u.email;
