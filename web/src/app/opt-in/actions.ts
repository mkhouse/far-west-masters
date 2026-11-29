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
 * would undo a STOP or change anything but consent — see lib/opt-in-rules.ts.
 */

import { redirect } from 'next/navigation'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { toE164 } from '@/lib/phone'
import { sendIntro } from '@/lib/intro'
import { decideOptIn, readUsssa, tooLong, type OptInError } from '@/lib/opt-in-rules'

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

  const fail = (error: OptInError): never => redirect(`/opt-in?error=${error}`)

  if (!first || !last) fail('name')
  if (!email.includes('@')) fail('email')
  if (!phoneRaw) fail('phone')
  // The checkbox is the consent. Without it there is nothing to record.
  if (!consented) fail('consent')
  if (tooLong({ first_name: first, last_name: last, email, phone: phoneRaw, usssa: usssaRaw })) {
    fail('long')
  }

  const phone = toE164(phoneRaw)
  const usssa = readUsssa(usssaRaw)
  if (usssa === undefined) return fail('usssa')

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
  // The form records consent and nothing else, because it cannot tell the member from
  // somebody who knows their number.
  const now = new Date().toISOString()
  const decision = member
    ? decideOptIn(member, { email, usssa }, now)
    : null

  // Always pending to begin with. It is marked linked only once consent is on the
  // record, so anything that goes wrong in between leaves it where an officer looks.
  const { data: submission, error: submitError } = await db
    .from('opt_in_submissions')
    .insert({
      first_name: first,
      last_name: last,
      email,
      usssa,
      phone_raw: phoneRaw,
      phone,
      consented,
      status: 'pending',
    })
    .select('id')
    .single()

  // This row is the evidence of consent. Without it nothing is recorded or sent, and
  // nobody is told it worked.
  if (submitError || !submission) {
    console.error('[opt-in] submission not saved', submitError)
    return fail('save')
  }

  if (!member || !decision) {
    // Held for review. Deliberately says nothing about whether they were
    // recognised — a public form should not report who is or is not a member.
    redirect('/opt-in?done=1')
  }

  // --- record consent ---
  if (decision.updates) {
    const { error } = await db.from('people').update(decision.updates).eq('id', member.id)
    // No consent on the record, so no text. The submission waits for an officer.
    if (error) {
      console.error('[opt-in] consent not recorded', error)
      redirect('/opt-in?done=1')
    }
  }

  if (decision.status === 'linked') {
    await db
      .from('opt_in_submissions')
      .update({ status: 'linked', person_id: member.id, linked_at: now, match_method: 'phone' })
      .eq('id', submission.id)
  }

  // --- send the intro text ---
  //
  // Only when they have not had one. The intro is what completes consent, and
  // sending it twice to somebody re-submitting the form would be noise.
  if (decision.sendIntro) {
    await sendIntro({
      personId: member.id as string,
      phone: phone!,
      submissionId: submission.id as string,
      audienceKind: 'opt_in_auto',
      // No officer sent it. Named rather than left blank, so the log does not imply
      // somebody did.
      sentBy: 'Opt-in form (automatic)',
    })
  }

  redirect('/opt-in?done=1')
}
