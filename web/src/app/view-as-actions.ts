'use server'

/** Start and stop viewing the app as another role. See lib/view-as.ts. */

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { requireAppUser } from '@/lib/auth'
import { readRole } from '@/lib/roles'
import { VIEW_AS_COOKIE, VIEW_AS_SECONDS } from '@/lib/view-as'

export async function viewAs(form: FormData) {
  await requireAppUser('admin')
  const role = readRole(form.get('role'))
  if (!role || role === 'admin') return
  ;(await cookies()).set(VIEW_AS_COOKIE, role, {
    maxAge: VIEW_AS_SECONDS,
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  })
  redirect(role === 'race_day' ? '/race-day' : '/admin')
}

/** Any signed-in officer: it only ever gives back what they already had. */
export async function stopViewing() {
  await requireAppUser('race_day')
  ;(await cookies()).delete(VIEW_AS_COOKIE)
  redirect('/admin')
}
