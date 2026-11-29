/**
 * Which hostname serves what.
 *
 * One Vercel project answers on several names (see "Hostnames" in RUNBOOK.md):
 *
 *   fwm-messaging-optin   the opt-in form only        → lib/opt-in-host.ts
 *   fwm-results           the public results only     → here
 *   fwm-apps              the officer app
 *   far-west-masters-web.vercel.app                   → redirects to fwm-apps
 *
 * Pure string handling, like opt-in-host.ts and for the same reason: these rules
 * decide whether a request reaches the officer tooling. They keep the tooling
 * out of sight; they are NOT what keeps it safe — sign-in and the role checks in
 * lib/auth.ts are.
 */

/** Where officers sign in, and where everything else is sent. */
export const OFFICER_ORIGIN = 'https://fwm-apps.mkinthehouse.com'

/**
 * The first label is exactly `fwm-results`, or `results` for the club's own
 * domain later. Exact rather than "contains": a git branch called
 * `fwm-results-x` produces a preview host that must stay a full preview.
 *
 * The same pattern is in next.config.ts, which runs before the proxy and cannot
 * import this. Change one, change the other.
 */
const RESULTS_HOST = /^(fwm-results|results)\./i

/** Does this Host header name a hostname that serves only public results? */
export function isResultsHost(host: string | null | undefined): boolean {
  return RESULTS_HOST.test(String(host ?? ''))
}

/** Vercel's built-in production address. Preview hosts are longer and differ. */
export function isVercelProductionHost(host: string | null | undefined): boolean {
  return String(host ?? '').toLowerCase() === 'far-west-masters-web.vercel.app'
}

/**
 * Twilio must never be redirected: it signs the URL it called, and a redirect
 * turns its POST into something else. Reports for texts sent before the move to
 * fwm-apps (2026-11-29) still arrive on the old host.
 */
export function isTwilioPath(path: string): boolean {
  return path.startsWith('/api/twilio/')
}

export type ResultsHostRoute =
  | { kind: 'serve' }
  | { kind: 'home' }
  | { kind: 'sign-in' }
  | { kind: 'to-results' }

/**
 * What a request to the results host gets.
 *
 * `sign-in`: a magic link opened here. It cannot be completed — the proof that
 * finishes a sign-in is a cookie on the host that asked for the link, and a
 * session here could not reach the officer pages anyway — so the officer is sent
 * to ask for a new one on the right host.
 */
export function routeOnResultsHost(path: string, hasCode: boolean): ResultsHostRoute {
  if (isTwilioPath(path)) return { kind: 'serve' }
  if (hasCode || path === '/auth/callback' || path === '/sign-in') return { kind: 'sign-in' }
  if (path === '/') return { kind: 'home' }
  if (path === '/results' || path.startsWith('/results/')) return { kind: 'serve' }
  if (path.startsWith('/_next/') || path === '/favicon.ico') return { kind: 'serve' }
  return { kind: 'to-results' }
}
