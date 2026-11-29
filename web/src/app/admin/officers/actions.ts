'use server'

/**
 * Changing who has access. Admins only, checked in every action: a page that checks is
 * no protection, because an action can be called without loading it.
 */

import { revalidatePath } from 'next/cache'
import { requireAppUser } from '@/lib/auth'
import * as officers from '@/lib/officers'

export type ActionState = { ok: boolean; message: string } | null

function done(outcome: officers.Outcome, message: string): ActionState {
  revalidatePath('/admin/officers')
  return outcome.ok ? { ok: true, message } : { ok: false, message: outcome.error }
}

export async function inviteOfficer(_: ActionState, form: FormData): Promise<ActionState> {
  const me = await requireAppUser('admin')
  const outcome = await officers.inviteOfficer(me.userId, {
    email: form.get('email'),
    role: form.get('role'),
    reason: form.get('reason'),
  })
  return done(outcome, 'Invited. No email has been sent: tell them yourself, as below.')
}

export async function revokeInvite(_: ActionState, form: FormData): Promise<ActionState> {
  const me = await requireAppUser('admin')
  return done(
    await officers.revokeInvite(me.userId, String(form.get('email') ?? '')),
    'Invitation revoked.'
  )
}

export async function changeRole(_: ActionState, form: FormData): Promise<ActionState> {
  const me = await requireAppUser('admin')
  return done(
    await officers.changeRole(
      me.userId,
      String(form.get('user_id') ?? ''),
      officers.readRole(form.get('role'))
    ),
    'Role changed.'
  )
}

export async function removeOfficer(_: ActionState, form: FormData): Promise<ActionState> {
  const me = await requireAppUser('admin')
  return done(
    await officers.removeOfficer(me.userId, String(form.get('user_id') ?? '')),
    'Access removed.'
  )
}
