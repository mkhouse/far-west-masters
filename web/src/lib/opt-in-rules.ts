/**
 * What the public opt-in form may do to a member's record.
 *
 * The form proves nothing about who is holding the phone: anyone who knows a
 * member's number can type it. So it may add what is missing, and may not undo or
 * replace anything. Those two go to the review queue instead (Melissa, 2026-11-29,
 * reversing the rules of 2026-08-12 and 2026-08-16):
 *
 *   * A STOP is never cleared here. Only a START text clears it, because that can
 *     only come from the phone itself. Twilio blocks the number until START anyway,
 *     so clearing it here only ever made our record disagree with theirs.
 *   * A different email address waits for an officer. The intro still goes out, so
 *     the form's promise holds.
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
  if (!member.usssa && sub.usssa) updates.usssa = sub.usssa
  if (!member.email) updates.email = sub.email

  const emailDiffers = !!member.email && !sameEmail(member.email, sub.email)

  return {
    status: emailDiffers ? 'pending' : 'linked',
    updates,
    sendIntro: !member.intro_sent_at && !member.sms_never,
  }
}
