// Authorization helpers.
//
// Authentication (who you are) comes from Supabase Auth via magic link.
// Authorization (what you may do) comes from the `app_users` table, which maps a
// Supabase user id to a role.
//
// Roles, per the project spec:
//   admin      season setup, race schedule, user management, everything below
//   processor  import and publish results, send messages
//   race_day   /race-day and nothing else: text the racers, on race days
//
// The public results pages need no login at all — they are rendered server-side
// and contain no member contact information.
import 'server-only'

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { atLeast, type AppRole } from './roles'
import { getUser } from './supabase/server'
import { supabaseAdmin } from './supabase/admin'
import { escapeLike, exactEmail } from './email-match'
import { inviteExpired } from './invitations'
import { VIEW_AS_COOKIE, viewedRole } from './view-as'

export type { AppRole }

export interface AppUser {
  userId: string
  email: string | null
  /** What they may do now. Lower than their grant while an admin views as another role. */
  role: AppRole
  /** An admin viewing as another role. They may send no texts: see lib/view-as.ts. */
  viewingAs: boolean
  personId: string | null
  /**
   * Their name, when the grant is linked to a member record.
   *
   * Null for an officer account with no `person_id` — an address with a grant
   * and nobody behind it — so every caller has to cope with having only the
   * email. Embedded in the `app_users` lookup rather than fetched separately:
   * that query runs on every protected page, and a second round trip for a
   * line of chrome would be felt on all of them.
   */
  name: string | null
}

/**
 * The signed-in officer, or null if not signed in or not authorized.
 *
 * Note the deliberate asymmetry: a valid Supabase login is not enough. Access
 * requires a matching row in `app_users`, which only an admin's decision creates. Signing in is not the same as being let in.
 *
 * Rows are created by claiming an invitation an admin recorded — see claimInvitation
 * below — and changed or removed at /admin/officers. The grant is read on every request,
 * so removing it takes effect on the next one.
 */
export async function getAppUser(): Promise<AppUser | null> {
  const user = await getUser()
  if (!user) return null

  // Read through the admin client: `app_users` is not readable by the API roles,
  // so the user's own client cannot look up its own role.
  const { data, error } = await supabaseAdmin()
    .from('app_users')
    .select('user_id, role, person_id, people(first_name, last_name)')
    .eq('user_id', user.id)
    .maybeSingle()

  if (error) return null

  // No grant yet. Before refusing, see whether an admin already decided this
  // person may come in. Reached only on the unauthorized path, so an ordinary
  // request by an already-granted officer never touches the invitations table.
  if (!data) return claimInvitation(user)

  const granted = data.role as AppRole
  const role =
    granted === 'admin'
      ? viewedRole(granted, (await cookies()).get(VIEW_AS_COOKIE)?.value)
      : granted

  return {
    userId: data.user_id as string,
    email: user.email ?? null,
    role,
    viewingAs: role !== data.role,
    personId: (data.person_id as string | null) ?? null,
    name: personName(data.people),
  }
}

/**
 * The embedded member record's name.
 *
 * PostgREST returns an embedded row as an object or, depending on how it reads
 * the relationship, a single-element array — both shapes appear elsewhere in
 * this codebase, so both are handled rather than assumed.
 */
function personName(embedded: unknown): string | null {
  const row = Array.isArray(embedded) ? embedded[0] : embedded
  if (!row || typeof row !== 'object') return null
  const { first_name: first, last_name: last } = row as {
    first_name?: string | null
    last_name?: string | null
  }
  const name = [first, last].filter(Boolean).join(' ').trim()
  return name || null
}

/**
 * Turn a standing invitation into a real grant, on first sign-in.
 *
 * Access still originates with an admin — the invitation is the decision, made in
 * advance. This only converts it, so that adding an officer does not require both
 * people to be present at the same time.
 *
 * The email address is the credential: whoever can read that mailbox becomes this
 * officer. So an invitation lasts 7 days, needs an address proved to be theirs, and
 * when made at /admin/officers belongs to the one account made with it. The database
 * checks all three again as it claims (migration 0038), so a revocation arriving
 * between the read and the claim wins.
 *
 * @returns the newly granted user, or null if there was no invitation for them.
 */
async function claimInvitation(user: {
  id: string
  email?: string
  email_confirmed_at?: string
}): Promise<AppUser | null> {
  if (!user.email || !user.email_confirmed_at) return null

  const db = supabaseAdmin()
  const lowered = user.email.toLowerCase()

  const { data: invite } = await db
    .from('app_user_invites')
    .select('email, created_at, account_id')
    .eq('email', lowered)
    .is('claimed_at', null)
    .maybeSingle()

  if (!invite) return null
  if (inviteExpired(invite.created_at as string)) return null
  if (invite.account_id && invite.account_id !== user.id) return null

  // Link to their member record where the emails match, so the send log shows a
  // name rather than an address. A missing link is survivable — the log falls back
  // to the email — so it must not stop the grant.
  const { data: candidates } = await db
    .from('people')
    .select('id, email')
    .ilike('email', escapeLike(lowered))
    .limit(20)

  const personId =
    exactEmail((candidates ?? []) as { id: string; email: string | null }[], lowered)?.id ?? null

  const { data: role, error } = await db.rpc('claim_officer_invite', {
    p_user: user.id,
    p_person: personId,
  })
  if (error || !role) return null

  // No name on this path: the member record has not been read. The next request goes
  // through getAppUser, which embeds it.
  return { userId: user.id, email: user.email, role: role as AppRole, viewingAs: false, personId, name: null }
}

/**
 * Require a signed-in officer, at least of this role.
 *
 * THE DEFAULT IS PROCESSOR, so a race-day account is refused by every page and action that
 * does not name it. Such an account is sent to its own page rather than shown an error;
 * the redirect throws, so nothing after the check runs. Otherwise throws rather than
 * returning null, so a forgotten check cannot silently become an authorization hole.
 */
export async function requireAppUser(role: AppRole = 'processor'): Promise<AppUser> {
  const appUser = await getAppUser()
  if (!appUser) throw new Error('UNAUTHORIZED')

  if (!atLeast(appUser.role, role)) {
    if (appUser.role === 'race_day') redirect('/race-day')
    throw new Error('FORBIDDEN')
  }

  return appUser
}

/**
 * For pages that show their own "Not authorized": null without a grant. A race-day account
 * is sent to its own page here too. Never call getAppUser from a page.
 */
export async function getOfficer(): Promise<AppUser | null> {
  const appUser = await getAppUser()
  if (appUser?.role === 'race_day') redirect('/race-day')
  return appUser
}
