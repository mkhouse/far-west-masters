import 'server-only'

/**
 * Who has access, and changing it.
 *
 * The rules — not yourself, not the last admin, still an admin — are in the database
 * (migration 0038), where two requests at once cannot get around them. This file is
 * what has to happen outside it: making and clearing up sign-in accounts.
 *
 * Nothing here checks who is asking. Every caller has been through
 * requireAppUser('admin') and passes that person as `actor`, whom the database checks
 * again.
 */

import { randomBytes } from 'node:crypto'
import { fetchAll } from './fetch-all'
import { inviteExpired } from './invitations'
import { invitees, type Invitee } from './invite-search'
import { readRole, type AppRole } from './roles'
import { supabaseAdmin } from './supabase/admin'

export type Outcome = { ok: true } | { ok: false; error: string }

export interface OfficerRow {
  user_id: string
  email: string
  role: AppRole
  last_sign_in_at: string | null
  person_id: string | null
  first_name: string | null
  last_name: string | null
  /** Nobody can change or remove them. Set in the SQL editor: migration 0040. */
  locked: boolean
}

export interface InviteRow {
  email: string
  role: AppRole
  created_at: string
  note: string | null
}

export interface ChangeRow {
  id: number
  at: string
  action: 'invited' | 'invite_revoked' | 'granted' | 'role_changed' | 'removed'
  actor_label: string
  subject_label: string
  old_role: AppRole | null
  new_role: AppRole | null
  reason: string | null
}

/** Lowercased and trimmed, or null if it could not be an address. */
export function readEmail(value: unknown): string | null {
  const email = String(value ?? '').trim().toLowerCase()
  return /^[^\s@%*,;]+@[^\s@%*,;]+\.[^\s@%*,;]+$/.test(email) && email.length <= 254 ? email : null
}

/** What the database refused is worded for an officer. Anything else is not. */
function failed(
  what: string,
  error: { code?: string; message: string }
): { ok: false; error: string } {
  if (error.code === 'P0001') return { ok: false, error: error.message }
  console.error('[officers]', what, error)
  return { ok: false, error: `Could not ${what}. Nothing was changed; try again.` }
}

export async function loadOfficers(): Promise<{
  officers: OfficerRow[]
  invites: InviteRow[]
  changes: ChangeRow[]
}> {
  const db = supabaseAdmin()
  const [officers, locks, invites, changes] = await Promise.all([
    db.rpc('list_officers'),
    db.from('app_users').select('user_id').eq('locked', true),
    db
      .from('app_user_invites')
      .select('email, role, created_at, note')
      .is('claimed_at', null)
      .order('created_at'),
    db
      .from('app_user_changes')
      .select('id, at, action, actor_label, subject_label, old_role, new_role, reason')
      .order('id', { ascending: false })
      .limit(20),
  ])
  // Thrown, not shown as an empty list: "nobody has access" would be a lie.
  const error = officers.error ?? locks.error ?? invites.error ?? changes.error
  if (error) throw new Error(`Officer accounts could not be read: ${error.message}`)

  return {
    officers: (officers.data as Omit<OfficerRow, 'locked'>[]).map((o) => ({
      ...o,
      locked: !!locks.data?.some((l) => l.user_id === o.user_id),
    })),
    invites: invites.data as InviteRow[],
    changes: changes.data as ChangeRow[],
  }
}

/** Everyone on file, for the invite form's search. */
export async function loadInvitees(officers: OfficerRow[], invites: InviteRow[]): Promise<Invitee[]> {
  const people = await fetchAll<{
    id: string
    first_name: string
    last_name: string
    email: string | null
  }>((from, to) =>
    supabaseAdmin()
      .from('people')
      .select('id, first_name, last_name, email')
      .order('id')
      .range(from, to)
  )
  return invitees(
    people,
    officers,
    // One that has expired can be sent again.
    invites.filter((i) => !inviteExpired(i.created_at)).map((i) => i.email)
  )
}

/**
 * A confirmed account for this address that nobody else can already be holding.
 *
 * WHY THE ACCOUNT IS MADE NOW. The address is the credential. Left until first sign-in,
 * a stranger could register it first with a password of their own and be waiting in it.
 */
async function accountFor(
  email: string
): Promise<{ id: string; created: boolean } | { error: string }> {
  const db = supabaseAdmin()
  const { data, error } = await db.rpc('officer_account', { p_email: email })
  if (error) return { error: failed('check that address', error).error }

  const existing = (data as Array<{ user_id: string; confirmed: boolean; has_access: boolean }>)[0]
  if (existing?.has_access) return { error: 'They already have access.' }

  if (existing?.confirmed) {
    // Whoever this is has read mail at the address, but may have set a password too. A
    // new random one ends any session they have; the sign-in link still works.
    const { error: e } = await db.auth.admin.updateUserById(existing.user_id, {
      password: randomBytes(32).toString('base64url'),
    })
    if (e) return { error: failed('secure the existing account', e).error }
    return { id: existing.user_id, created: false }
  }

  if (existing) {
    // Registered by somebody who never proved the address is theirs. Never signed in,
    // so nothing refers to it.
    const { error: e } = await db.auth.admin.deleteUser(existing.user_id)
    if (e) return { error: failed('replace the unconfirmed account', e).error }
  }

  // Confirmed and with no password: the only way in is a link sent to the address.
  const { data: made, error: e } = await db.auth.admin.createUser({ email, email_confirm: true })
  if (e || !made.user) {
    return { error: failed('create the account', e ?? { message: 'no user returned' }).error }
  }
  return { id: made.user.id, created: true }
}

export async function inviteOfficer(
  actor: string,
  input: { email: unknown; role: unknown; reason: unknown }
): Promise<Outcome> {
  const email = readEmail(input.email)
  if (!email) return { ok: false, error: 'Enter one email address.' }
  const reason = String(input.reason ?? '').trim()
  if (!reason) return { ok: false, error: 'Say why they need access.' }

  const role = readRole(input.role)
  if (!role) return { ok: false, error: 'Choose a role.' }

  const account = await accountFor(email)
  if ('error' in account) return { ok: false, error: account.error }

  const { error } = await supabaseAdmin().rpc('invite_officer', {
    p_actor: actor,
    p_email: email,
    p_role: role,
    p_reason: reason,
    p_account_id: account.id,
  })
  if (error) {
    if (account.created) await supabaseAdmin().auth.admin.deleteUser(account.id)
    return failed('record the invitation', error)
  }
  return { ok: true }
}

export async function revokeInvite(actor: string, email: string): Promise<Outcome> {
  const db = supabaseAdmin()
  const { data, error } = await db.rpc('revoke_officer_invite', { p_actor: actor, p_email: email })
  if (error) return failed('revoke the invitation', error)

  // The account was made for the invitation and never used. Harmless if this fails: it
  // has no access, and the next invitation reuses it.
  if (data) {
    const { error: e } = await db.auth.admin.deleteUser(data as string)
    if (e) console.error('[officers] unused account not deleted', e)
  }
  return { ok: true }
}

export async function changeRole(actor: string, user: string, to: unknown): Promise<Outcome> {
  const role = readRole(to)
  if (!role) return { ok: false, error: 'Choose a role.' }
  const { error } = await supabaseAdmin().rpc('change_officer_role', {
    p_actor: actor,
    p_user: user,
    p_role: role,
  })
  return error ? failed('change their role', error) : { ok: true }
}

export async function removeOfficer(actor: string, user: string): Promise<Outcome> {
  const { error } = await supabaseAdmin().rpc('remove_officer', { p_actor: actor, p_user: user })
  return error ? failed('remove their access', error) : { ok: true }
}
