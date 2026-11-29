/**
 * What the public opt-in form may do to a member's record.
 *
 * The form proves nothing about who is holding the phone: anyone who knows a
 * member's number can type it. So all it records on a member is consent. Anything else
 * goes to the review queue (Melissa, 2026-11-29, reversing the rules of 2026-08-12 and
 * 2026-08-16):
 *
 *   * A STOP is never cleared here. Only a START text clears it, because that can
 *     only come from the phone itself. Twilio blocks the number until START anyway,
 *     so clearing it here only ever made our record disagree with theirs.
 *   * A different email address, or one where there was none, waits for an officer. An
 *     address is where an officer's invitation would go. The intro still goes out, so
 *     the form's promise holds.
 *   * A USSA number where there was none waits too. It decides whose results are whose.
 *
 * Pure, so the rules can be tested without a database.
 */
import { sameEmail } from './email-match'

/** Longest accepted values. 254 is the longest valid email address. */
export const OPT_IN_LIMITS = {
  first_name: 80,
  last_name: 80,
  email: 254,
  phone: 40,
  usssa: 20,
} as const

/** Is any field longer than the form allows? */
export function tooLong(fields: Record<keyof typeof OPT_IN_LIMITS, string>): boolean {
  return (Object.keys(OPT_IN_LIMITS) as (keyof typeof OPT_IN_LIMITS)[]).some(
    (k) => fields[k].length > OPT_IN_LIMITS[k]
  )
}

/**
 * The digits of a USSA number, null when none was given, undefined when it is not one.
 *
 * The letter prefix is dropped, as everywhere else. The length is capped because a
 * number too big for the column would lose the whole submission.
 */
export function readUsssa(raw: string): number | null | undefined {
  const digits = raw.replace(/[\s-]/g, '').replace(/^[A-Za-z]+/, '')
  if (!digits) return null
  return /^\d{1,10}$/.test(digits) ? Number(digits) : undefined
}

/** What the form says when it refuses. The page shows only these, by name. */
const OPT_IN_ERRORS = {
  name: 'Please give your first and last name.',
  email: 'Please give a valid email address.',
  phone: 'Please give a mobile number.',
  consent: 'Please tick the box to consent to SMS messaging.',
  long: 'One of those answers is too long. Please check and try again.',
  usssa: 'A USSA number is digits, with or without a letter in front. You can leave it blank.',
  save: 'We could not save that. Please try again.',
} as const
export type OptInError = keyof typeof OPT_IN_ERRORS

/** Null for a name that is not one of ours, so a link cannot put words on the page. */
export function optInErrorText(name: string | undefined): string | null {
  return name && Object.hasOwn(OPT_IN_ERRORS, name) ? OPT_IN_ERRORS[name as OptInError] : null
}

export interface OptInMember {
  email: string | null
  opt_in_at: string | null
  intro_sent_at: string | null
  opted_out_at: string | null
  sms_never: boolean
  usssa: number | null
}

export interface OptInDecision {
  /** 'pending' holds the submission for an officer, even though a member matched. */
  status: 'linked' | 'pending'
  /** Columns to write on the member. Null means leave the record entirely alone. */
  updates: Record<string, unknown> | null
  sendIntro: boolean
}

export function decideOptIn(
  member: OptInMember,
  sub: { email: string; usssa: number | null },
  now: string
): OptInDecision {
  // They told us to stop. Nothing about them changes on the strength of a form.
  if (member.opted_out_at) return { status: 'pending', updates: null, sendIntro: false }

  const updates: Record<string, unknown> = { updated_at: now }
  // The first consent is the one that matters; re-submitting does not reset it.
  if (!member.opt_in_at) updates.opt_in_at = now

  const held = !sameEmail(member.email, sub.email) || (!member.usssa && !!sub.usssa)

  return {
    status: held ? 'pending' : 'linked',
    updates,
    sendIntro: !member.intro_sent_at && !member.sms_never,
  }
}
