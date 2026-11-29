'use server'

/** Start and stop viewing the app as a processor. See lib/view-as.ts. */

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { requireAppUser } from '@/lib/auth'
import { VIEW_AS_COOKIE, VIEW_AS_SECONDS } from '@/lib/view-as'

export async function viewAsProcessor() {
  await requireAppUser('admin')
  ;(await cookies()).set(VIEW_AS_COOKIE, 'processor', {
    maxAge: VIEW_AS_SECONDS,
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  })
  redirect('/admin')
}

/** Any signed-in officer: it only ever gives back what they already had. */
export async function stopViewing() {
  await requireAppUser()
  ;(await cookies()).delete(VIEW_AS_COOKIE)
  redirect('/admin')
}
