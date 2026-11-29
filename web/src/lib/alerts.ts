import 'server-only'

/**
 * Telling an officer why something was refused, across a redirect.
 *
 * The words travel in a cookie, never in the address. They used to be in `?error=`, so a
 * link could put a stranger's words in a red box on an officer's page. A cookie can only be
 * set by this site. `?error=1` just says to look.
 */

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'

export const ALERT_COOKIE = 'fwm-alert'
/** Long enough for the redirect. */
const SECONDS = 60

/** Short enough, encoded, to fit in a cookie. */
function fit(text: string): string {
  const cut = text.slice(0, 1000)
  return encodeURIComponent(cut.toWellFormed()).length > 3000 ? cut.slice(0, 300) : cut
}

export async function redirectWithAlert(
  page: string,
  text: string,
  params: Record<string, string> = {}
): Promise<never> {
  ;(await cookies()).set(ALERT_COOKIE, JSON.stringify([page, fit(text).toWellFormed()]), {
    maxAge: SECONDS,
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  })
  redirect(`${page}?${new URLSearchParams({ ...params, error: '1' })}`)
}

/** What to show on this page, or null. `error` is the page's own parameter. */
export async function readAlert(page: string, error: string | undefined): Promise<string | null> {
  if (!error) return null
  try {
    const [forPage, text] = JSON.parse((await cookies()).get(ALERT_COOKIE)?.value ?? '')
    return forPage === page && typeof text === 'string' ? text : null
  } catch {
    return null
  }
}
