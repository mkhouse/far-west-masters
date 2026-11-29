/**
 * How the sign-in cookies are stored. Pure. Used by both places that write them:
 * lib/supabase/server.ts and proxy.ts.
 *
 * Supabase's own defaults let scripts on the page read them and keep them 400 days. Nothing
 * here reads them in the browser, so scripts cannot. The lifetime is set here rather than
 * in `cookieOptions`, because @supabase/ssr replaces any lifetime given there.
 */

/** Since last use: every refresh starts it again. */
export const SESSION_SECONDS = 30 * 24 * 60 * 60

export function sessionCookie<T extends object>(options: T | undefined) {
  const maxAge = (options as { maxAge?: number } | undefined)?.maxAge
  return {
    path: '/',
    ...options,
    httpOnly: true,
    // Not on http://localhost, where a secure cookie would not be kept.
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    // Zero means delete, and must stay zero.
    maxAge: Math.min(maxAge ?? SESSION_SECONDS, SESSION_SECONDS),
  }
}
