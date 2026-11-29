/**
 * Paths that require a signed-in officer. Everything else is public.
 *
 * This only decides who is sent to sign in. Each page and action still checks the
 * grant itself (lib/auth.ts). The test beside this file fails when a page exists that
 * is neither listed here nor named there as public, because the failure mode is a new
 * route that is public by default with nothing complaining.
 */
export const PROTECTED = ['/account', '/admin', '/process', '/messages', '/members', '/race-day']

export function isProtectedPath(path: string): boolean {
  return PROTECTED.some((p) => path === p || path.startsWith(`${p}/`))
}
