/**
 * What the sign-in page says when it cannot send a link, or a link does not work.
 *
 * Pure, deliberately not `server-only` — same reasoning as format.ts and phone.ts.
 *
 * THE PAGE SHOWS ONLY THESE WORDS, chosen by name in the address. It used to show
 * whatever the address said, so a link could put a stranger's words on the officers'
 * sign-in page. And it used to show Supabase's own message, which on 2 November 2026 was
 * the literal string "{}" when the mailbox password changed. The real cause was in
 * Supabase's auth logs; the raw message is logged to Vercel too.
 */

const SIGN_IN_ERRORS = {
  no_email: 'Enter an email address.',
  bad_email: 'That does not look like an email address. Check it and try again.',
  rate_limited: 'Email rate limit exceeded. Wait a while, then try again.',
  send_failed:
    'Could not send the sign-in email. This is a problem at our end, not with your ' +
    'address — the email service is refusing to send. See RUNBOOK.md ' +
    '("Sign-in emails never arrive") for where to look.',
  no_code: 'That link is missing its sign-in code. Request another.',
  link_expired: 'That sign-in link has expired or was already used. Request another.',
} as const
export type SignInError = keyof typeof SIGN_IN_ERRORS

/** Null for a name that is not one of ours. */
export function signInErrorText(name: string | undefined): string | null {
  return name && Object.hasOwn(SIGN_IN_ERRORS, name) ? SIGN_IN_ERRORS[name as SignInError] : null
}

/**
 * Did Supabase refuse because the address has no account?
 *
 * That must look exactly like success. With sign-up off, it is the one answer that would
 * turn the form into a way to find out which addresses are officers.
 */
export function isUnknownAddress(error: { code?: string; message?: string }): boolean {
  return (
    error.code === 'otp_disabled' ||
    error.code === 'signup_disabled' ||
    /signups? not allowed/i.test(error.message ?? '')
  )
}

/**
 * Did this address ask again within the minute?
 *
 * Only an address with an account is ever told so, so this must look like success too.
 * The page tells everybody to wait and ask again, because asking replaces the browser's
 * half of the sign-in, so the first link no longer works either.
 *
 * Told by its words: the project-wide limit has the same code, and is worth seeing.
 */
export function isTooSoon(error: { message?: string }): boolean {
  return /only request this (after|once every)/i.test(error.message ?? '')
}

/** Which of our messages fits. "{}" and anything unrecognised is send_failed. */
export function signInErrorName(raw: string | null | undefined): SignInError {
  const message = String(raw ?? '')
  if (/rate limit/i.test(message)) return 'rate_limited'
  if (/invalid format|email.*is invalid/i.test(message)) return 'bad_email'
  return 'send_failed'
}
