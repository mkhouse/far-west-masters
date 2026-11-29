'use server'

/**
 * The public opt-in form's submit action.
 *
 * This is the only place in the system a stranger can write anything, so it is
 * written defensively:
 *
 *   * A submission is stored as a submission, never straight into `people`.
 *   * A text is only ever sent to a phone number that is ALREADY a member's. The
 *     form cannot be used to message an arbitrary number.
 *   * Nothing here trusts the browser beyond the five values it collected.
 *
 * On an exact phone match the member is linked, consent is recorded, and the intro
 * text goes out immediately — because the form promises "you will receive an
 * introductory SMS message shortly after you complete this form", and a promise
 * made to a member should not depend on an officer being at a screen.
 *
 * With no match, the submission waits for the review queue. Nothing is created and
 * nothing is sent: an unmatched submission is a question for a human. So is one that
 * would undo a STOP or replace an email address — see lib/opt-in-rules.ts.
 */

import { redirect } from 'next/navigation'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { toE164 } from '@/lib/phone'
import { sendIntro } from '@/lib/intro'
import { decideOptIn, tooLong } from '@/lib/opt-in-rules'

/** How recently the same number must have submitted to be treated as a repeat. */
const DUPLICATE_WINDOW_MINUTES = 10

export async function submitOptIn(formData: FormData) {
  // Honeypot. A field no human sees and every naive bot fills in. Chosen over a
  // CAPTCHA deliberately: the members most likely to be defeated by a CAPTCHA are
  // exactly the ones this form exists to reach.
  if (String(formData.get('website') ?? '')) {
    // Answer as though it worked. Telling a bot it was detected only teaches it.
    redirect('/opt-in?done=1')
  }

  const first = String(formData.get('first_name') ?? '').trim()
  const last = String(formData.get('last_name') ?? '').trim()
  const email = String(formData.get('email') ?? '').trim()
  const phoneRaw = String(formData.get('phone') ?? '').trim()
  const usssaRaw = String(formData.get('usssa') ?? '').trim()
  const consented = formData.get('consent') === 'on'

  const fail = (msg: string) =>
    redirect(`/opt-in?error=${encodeURIComponent(msg)}`)

  if (!first || !last) fail('Please give your first and last name.')
  if (!email.includes('@')) fail('Please give a valid email address.')
  if (!phoneRaw) fail('Please give a mobile number.')
  // The checkbox is the consent. Without it there is nothing to record.
  if (!consented) fail('Please tick the box to consent to SMS messaging.')
  if (tooLong({ first_name: first, last_name: last, email, phone: phoneRaw, usssa: usssaRaw })) {
    fail('One of those answers is too long. Please check and try again.')
  }

  const phone = toE164(phoneRaw)
  // The letter prefix on a USSA number is dropped, as everywhere else.
  const usssa = usssaRaw.replace(/[\s-]/g, '').replace(/^[A-Za-z]+/, '')

  const db = supabaseAdmin()

  // A repeat submission from the same number is almost always someone pressing the
  // button twice, and should not produce a second intro text.
  if (phone) {
    const since = new Date(Date.now() - DUPLICATE_WINDOW_MINUTES * 60_000).toISOString()
    const { data: recent } = await db
      .from('opt_in_submissions')
      .select('id')
      .eq('phone', phone)
      .gte('created_at', since)
      .limit(1)
      .maybeSingle()

    if (recent) redirect('/opt-in?done=1')
  }

  // Match on the normalised phone number, whatever the member's status — an
  // out-of-region racer or a lapsed member opting in is still that person.
  const { data: member } = phone
    ? await db
        .from('people')
        .select('id, first_name, last_name, email, opt_in_at, intro_sent_at, opted_out_at, sms_never, usssa')
        .eq('phone', phone)
        .maybeSingle()
    : { data: null }

  // What this may change, and whether it waits for an officer: lib/opt-in-rules.ts.
  // The form never clears a STOP and never replaces an email address, because it
  // cannot tell the member from somebody who knows their number.
  const usssaNumber = usssa ? Number(usssa) : null
  const now = new Date().toISOString()
  const decision = member
    ? decideOptIn(member, { email, usssa: usssaNumber }, now)
    : null
  const linked = decision?.status === 'linked'

  const { data: submission } = await db
    .from('opt_in_submissions')
    .insert({
      first_name: first,
      last_name: last,
      email,
      usssa: usssaNumber,
      phone_raw: phoneRaw,
      phone,
      consented,
      status: linked ? 'linked' : 'pending',
      person_id: linked ? member!.id : null,
      linked_at: linked ? now : null,
      match_method: linked ? 'phone' : null,
    })
    .select('id')
    .single()

  if (!member || !decision) {
    // Held for review. Deliberately says nothing about whether they were
    // recognised — a public form should not report who is or is not a member.
    redirect('/opt-in?done=1')
  }

  // --- record consent ---
  if (decision.updates) {
    await db.from('people').update(decision.updates).eq('id', member.id)
  }

  // --- send the intro text ---
  //
  // Only when they have not had one. The intro is what completes consent, and
  // sending it twice to somebody re-submitting the form would be noise.
  if (decision.sendIntro) {
    await sendIntro({
      personId: member.id as string,
      phone: phone!,
      submissionId: (submission?.id as string) ?? null,
      audienceKind: 'opt_in_auto',
      // No officer sent it. Named rather than left blank, so the log does not imply
      // somebody did.
      sentBy: 'Opt-in form (automatic)',
    })
  }

  redirect('/opt-in?done=1')
}
