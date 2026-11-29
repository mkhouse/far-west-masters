-- Migration 0039 — an account that can only text a race, on race day
--
-- For officials. Adds the role and nothing else: nobody has it until an admin invites or
-- changes somebody at /admin/officers. What it may do is decided in the app, where every
-- page and action refuses it unless it says otherwise (web/src/lib/auth.ts).
--
-- APPLY BEFORE deploying the code that offers it. The code already running never offers
-- it, so nothing changes in between.
--
-- A role cannot be removed from this list again, only left unused.
--
-- Safe to run after migrations 0001-0038, and safe to re-run.

alter type public.app_role add value if not exists 'race_day';

-- Should list admin, processor, race_day.
select enumlabel from pg_enum
where enumtypid = 'public.app_role'::regtype
order by enumsortorder;
