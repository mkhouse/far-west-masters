import 'server-only'

/**
 * Sending a message. The only irreversible thing this system does.
 *
 * One copy, shared by Compose and the race-day page, because the consent gate, the
 * limits, the duplicate check and the log must never differ between them. The order
 * matters:
 *
 *   1. the caller has authorised the sender
 *   2. re-resolve the audience
 *   3. re-check length and emoji limits
 *   4. record the message BEFORE sending anything
 *   5. send, recording each result
 *
 * Step 2 is the important one. The recipient list is never taken from the browser: a
 * stale page, a manipulated form, or a race with an import running would otherwise
 * decide who gets a text.
 *
 * Not a 'use server' file: everything exported from one can be called from a browser,
 * and this checks nobody's grant.
 */

import { resolveAudience, type AudienceKind } from './audiences'
import { audienceRecord } from './audience-record'
import type { AppUser } from './auth'
import { peopleMatching } from './directory'
import type { MemberFilter } from './member-filters'
import { replyContactPhone } from './reply-contacts'
import { additionsLength, checkSendability, composeBody } from './sms/segments'
import { sendMany, twilioConfig } from './sms/twilio'
import { supabaseAdmin } from './supabase/admin'
import { describePlaceholders, findPlaceholders } from './templates'
import { NO_TEXTS_WHILE_VIEWING } from './view-as'

/** Why nothing was sent, worded for the officer. */
export class SendRefused extends Error {}

function fail(message: string): never {
  throw new SendRefused(message)
}

export interface OutgoingMessage {
  body: string
  kind: AudienceKind
  groupId?: string
  series?: string
  raceIds?: string[]
  personIds?: string[]
  filter?: MemberFilter
  category: string
  purpose: string | null
  repliesMonitored: boolean
  replyNotice: string | null
  replyPersonId: string | null
}

/** Consent-relevant columns, matching the audience module. */
const GATE = 'id, phone, opted_out_at, sms_never, opt_in_at, intro_sent_at'

interface GatePerson {
  id: string
  phone: string | null
  opted_out_at: string | null
  sms_never: boolean
  opt_in_at: string | null
  intro_sent_at: string | null
}

/**
 * The actual recipients for an audience.
 *
 * Mirrors resolveAudience, which returns counts; this returns the people. They read
 * from the same columns and apply the same rules, and both must stay in step — if
 * they ever disagree, the count shown before sending would not match who received
 * the message.
 */
async function recipientsFor(
  kind: AudienceKind,
  opts: {
    series?: string
    raceIds?: string[]
    groupId?: string
    personIds?: string[]
    filter?: MemberFilter
  }
): Promise<{ people: GatePerson[]; incompleteConsent: boolean }> {
  const db = supabaseAdmin()

  const passesGate = (p: GatePerson) =>
    !!p.phone && !p.opted_out_at && !p.sms_never && !!p.opt_in_at && !!p.intro_sent_at

  switch (kind) {
    case 'people': {
      // Members chosen by hand. Filtered by exactly the same predicate as every
      // audience below — picking somebody by name is a decision by an officer, and
      // an officer's decision is not the member's consent.
      const ids = (opts.personIds ?? []).filter(Boolean)
      if (!ids.length) return { people: [], incompleteConsent: false }

      const { data } = await db.from('people').select(GATE).in('id', ids)

      return {
        people: ((data ?? []) as GatePerson[]).filter(passesGate),
        incompleteConsent: false,
      }
    }

    case 'group': {
      // Groups always apply the consent gate — see migration 0020. There is
      // deliberately no per-group escape hatch: an audience that can silently skip
      // consent gets set once for a good reason and then forgotten.
      if (!opts.groupId) return { people: [], incompleteConsent: false }
      const { data: rows } = await db
        .from('recipient_group_members')
        .select(`people!inner(${GATE})`)
        .eq('group_id', opts.groupId)

      const people = (rows ?? [])
        .map((r) => {
          const p = (r as { people: GatePerson | GatePerson[] }).people
          return Array.isArray(p) ? p[0] : p
        })
        .filter(Boolean) as GatePerson[]

      return { people: people.filter(passesGate), incompleteConsent: false }
    }

    case 'all_eligible': {
      const { data } = await db.from('people').select(GATE)
      return {
        people: ((data ?? []) as GatePerson[]).filter(passesGate),
        incompleteConsent: false,
      }
    }

    case 'always': {
      const { data } = await db.from('people').select(GATE).eq('sms_always', true)
      return {
        people: ((data ?? []) as GatePerson[]).filter(passesGate),
        incompleteConsent: false,
      }
    }

    case 'filtered': {
      // A slice of the members directory. The filter selects candidates; the
      // consent gate applies on top, unconditionally — so no filter combination
      // can reach anyone who has not opted in.
      if (!opts.filter) return { people: [], incompleteConsent: false }

      const candidates = await peopleMatching(opts.filter)
      return {
        people: candidates.filter(passesGate),
        incompleteConsent: false,
      }
    }

    case 'intro_pending': {
      // Opted in, not yet sent the intro text that completes their consent.
      //
      // Note what is still required: opt_in_at. This is not a bypass — nothing in
      // this system messages anyone who has not opted in. FWM's consent flow, as
      // described to Twilio when the toll-free number was verified, is form first
      // and then intro text, so an intro text always follows a form submission.
      const { data } = await db
        .from('people')
        .select(GATE)
        .not('opt_in_at', 'is', null)
        .is('intro_sent_at', null)

      const people = ((data ?? []) as GatePerson[]).filter(
        (p) => !!p.phone && !p.opted_out_at && !p.sms_never
      )
      return { people, incompleteConsent: true }
    }

    case 'race': {
      const ids = (opts.raceIds ?? []).filter(Boolean)
      if (ids.length === 0) return { people: [], incompleteConsent: false }
      const { data: entries } = await db
        .from('race_entries')
        .select(`person_id, people!inner(${GATE})`)
        .in('race_id', ids)

      // De-duplicated by person: a weekend selection lists somebody racing both
      // days twice, and they are one person who gets one text.
      const seen = new Map<string, GatePerson>()
      for (const e of (entries ?? []) as Array<{
        person_id: string | null
        people: GatePerson | GatePerson[]
      }>) {
        if (!e.person_id || seen.has(e.person_id)) continue
        const p = Array.isArray(e.people) ? e.people[0] : e.people
        if (p) seen.set(e.person_id, p)
      }

      return { people: [...seen.values()].filter(passesGate), incompleteConsent: false }
    }

    case 'series': {
      if (!opts.series) return { people: [], incompleteConsent: false }
      const { data: entries } = await db
        .from('race_entries')
        .select(`person_id, people!inner(${GATE}), races!inner(series)`)
        .eq('races.series', opts.series)

      const seen = new Map<string, GatePerson>()
      for (const e of (entries ?? []) as Array<{
        person_id: string | null
        people: GatePerson | GatePerson[]
      }>) {
        if (!e.person_id || seen.has(e.person_id)) continue
        const p = Array.isArray(e.people) ? e.people[0] : e.people
        if (p) seen.set(e.person_id, p)
      }
      const all = [...seen.values()]

      return { people: all.filter(passesGate), incompleteConsent: false }
    }
  }
}

/** Send it, or throw SendRefused having sent nothing. */
export async function deliver(
  appUser: AppUser,
  outgoing: OutgoingMessage
): Promise<{ messageId: string; sent: number; failed: number }> {
  const { body, kind, groupId, series, filter, category, purpose } = outgoing
  const { repliesMonitored, replyNotice, replyPersonId } = outgoing
  const raceIds = outgoing.raceIds ?? []
  // Sorted so that the same people chosen in another order are the same audience.
  const personIds = [...(outgoing.personIds ?? [])].sort()
  const db = supabaseAdmin()

  if (appUser.viewingAs) fail(NO_TEXTS_WHILE_VIEWING)
  if (!body) fail('Nothing to send — the message is empty.')

  // --- no unfilled blanks ---
  //
  // The composer disables the button while a placeholder remains, but a disabled
  // button is a courtesy, not a control: this action is reachable directly, and a tab
  // left open while somebody edited the template would submit stale text. Checked
  // here because this is the last point before the words reach a phone.
  //
  // Deliberately checks for ANY placeholder rather than a known list. A template
  // containing {race director} is a mistake, and sending those literal characters to
  // three hundred members is exactly the mistake worth refusing.
  const blanks = findPlaceholders(body)
  if (blanks.length) {
    fail(
      `This message still has blanks in it. ` +
        `${describePlaceholders(blanks.map((b) => `{${b}}`))} ` +
        `Fill them in before sending — nothing was sent.`
    )
  }

  const tw = twilioConfig()
  if ('missing' in tw) {
    fail(`Sending is not configured yet. Missing: ${tw.missing.join(', ')}`)
  }

  // Re-resolve on the server. Never trust a recipient list from the browser.
  const { people, incompleteConsent } = await recipientsFor(kind, {
    series,
    raceIds,
    groupId,
    personIds,
    filter,
  })
  if (!people.length) fail('That audience has nobody in it right now.')

  // Re-check the limits too. The client shows them, but the client can be stale.
  const settingsRows = await db.from('app_settings').select('key, value')
  const setting = (k: string, d: string) =>
    settingsRows.data?.find((r) => r.key === k)?.value ?? d

  // What the app adds after the sender stops typing. The cost is measured from the
  // assembled message rather than assumed, so the counter cannot disagree with what
  // actually goes out.
  const additions = {
    replyNotice,
    optOutText: setting('sms_optout_text', 'Text STOP to stop'),
  }

  const verdict = checkSendability(body, people.length, {
    appendedLength: additionsLength(body, additions),
    warnSegments: parseInt(setting('sms_warn_segments', '2'), 10),
    maxSegments: parseInt(setting('sms_max_segments', '3'), 10),
    maxEmoji: parseInt(setting('sms_max_emoji', '3'), 10),
  })
  if (verdict.blocked) fail(verdict.reason ?? 'This message cannot be sent.')

  // Where replies go, resolved to a number now and stored, so reassigning an
  // officer later cannot re-route this message's replies.
  let replyForwardTo: string | null = null
  if (replyPersonId) {
    replyForwardTo = await replyContactPhone(replyPersonId)
    // Not quietly the default number: the sender chose where replies go.
    if (!replyForwardTo) {
      fail('Replies cannot go to that person. Choose somebody else. Nothing was sent.')
    }
  }

  // --- duplicate guard ---
  //
  // The button cannot be clicked twice, but a browser can still resubmit: a
  // refresh, a back-button, a flaky connection retried, or two officers acting on
  // the same request minutes apart. Any of those sends the whole audience a second
  // copy, and a text cannot be unsent.
  //
  // So: refuse an identical message to the same audience from the same officer
  // inside a short window. Deliberately narrow — a genuinely intended repeat is
  // rare, and waiting a few minutes is a far smaller cost than texting ninety
  // people twice.
  const DUPLICATE_WINDOW_MINUTES = 10
  const since = new Date(Date.now() - DUPLICATE_WINDOW_MINUTES * 60_000).toISOString()

  // Matched on the specific audience, not just its kind — the same words sent to
  // two different groups is a normal thing to do, and must not be mistaken for a
  // double-click.
  let duplicateQuery = db
    .from('messages')
    .select('id, created_at')
    .eq('created_by', appUser.userId)
    .eq('body', body)
    .eq('audience_kind', kind)
    .gte('created_at', since)

  duplicateQuery = groupId
    ? duplicateQuery.eq('group_id', groupId)
    : duplicateQuery.is('group_id', null)

  duplicateQuery = series
    ? duplicateQuery.eq('series', series)
    : duplicateQuery.is('series', null)

  // The recipients, races or filter: see audienceRecord. First needed one-to-one.
  //
  // Without this the guard breaks the workflow it is supposed to protect. Group and
  // series are both null for a person send, so an identical body would match ANY
  // recent one-to-one message — and working through five new members with the same
  // template is the ordinary use of this feature, not a double-click.
  //
  // It is not enough that the body usually differs. Two of the eight templates carry
  // no {first name} at all — the event waiver is the same words for everybody — so
  // those would collide every time.
  //
  // The person is read from `audience`, the jsonb column that already carries the
  // filter spec for a filtered send, rather than a new column.
  const record = audienceRecord(kind, { filter, personIds, raceIds })
  for (const [key, value] of Object.entries(record ?? {})) {
    duplicateQuery = duplicateQuery.eq(`audience->>${key}`, value)
  }

  const { data: recent } = await duplicateQuery.limit(1).maybeSingle()

  if (recent) {
    const id = (recent as { id: string }).id
    fail(
      `That exact message was already sent to this audience in the last ` +
        `${DUPLICATE_WINDOW_MINUTES} minutes. If you meant to send it again, wait ` +
        `a few minutes or change the wording. Open /messages/${id} to see what went out.`
    )
  }

  const audience = await resolveAudience(kind, {
    series,
    raceIds,
    groupId,
    personIds,
    filter,
  })

  // Who is sending, in a form a person can read months from now. Stored on the
  // message rather than looked up later: `created_by` points into the auth schema,
  // which the app cannot read, and a name joined through `people` would vanish if
  // that member's details were ever scrubbed. See migration 0017.
  let sentBy = appUser.email
  if (appUser.personId) {
    const { data: me } = await db
      .from('people')
      .select('first_name, last_name')
      .eq('id', appUser.personId)
      .maybeSingle()
    const name = `${me?.first_name ?? ''} ${me?.last_name ?? ''}`.trim()
    if (name) sentBy = name
  }

  // Record the message before sending. If the process dies mid-send, the record
  // exists and the per-recipient rows show how far it got — far better than
  // messages having gone out with nothing to show for them.
  const { data: message, error: msgError } = await db
    .from('messages')
    .insert({
      body,
      category,
      purpose,
      audience_kind: kind,
      audience_label: audience.label,
      group_id: groupId ?? null,
      series: series ?? null,
      // The filter spec, so the log can say exactly which slice was messaged and
      // the same set could be rebuilt later. `audience` is the jsonb column that
      // has been unused since the initial schema; this is what it was for.
      // What defined this audience beyond its kind: the filter spec for a filtered
      // send, the recipient for a one-to-one one. Both make the log able to say
      // exactly who was messaged and why, months later.
      audience: record,
      bypassed_consent_gate: incompleteConsent,
      replies_monitored: repliesMonitored,
      reply_notice: replyNotice,
      reply_forward_to: replyForwardTo,
      reply_forward_person_id: replyPersonId,
      status: 'sending',
      segments: verdict.info.segments,
      created_by: appUser.userId,
      sent_by: sentBy,
    })
    .select('id')
    .single()

  if (msgError || !message) fail(`Could not record the message: ${msgError?.message}`)

  const messageId = (message as { id: string }).id
  const text = composeBody(body, additions)

  // Ask Twilio to report delivery state back. Without this a send is only ever
  // known to have been "accepted", which is not the same as delivered — a
  // disconnected number would look like a success forever.
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL
  const statusCallback = siteUrl?.startsWith('https://')
    ? `${siteUrl}/api/twilio/status`
    : undefined

  const results = await sendMany(
    tw.config,
    people.map((p) => ({ personId: p.id, phone: p.phone! })),
    text,
    { statusCallback }
  )

  await db.from('message_recipients').insert(
    results.map((r) => ({
      message_id: messageId,
      person_id: r.personId,
      phone: r.to,
      twilio_sid: r.sid ?? null,
      status: r.error ? 'failed' : (r.status ?? 'queued'),
      delivery_status: r.status ?? null,
      error: r.error ?? null,
      error_code: r.errorCode ?? null,
      segments: r.segments ?? verdict.info.segments,
      sent_at: r.error ? null : new Date().toISOString(),
    }))
  )

  // --- record that the intro text was sent ---
  //
  // This is what completes someone's consent: they opted in on the form, and this
  // send is the confirmation that closes the loop. Until it is stamped, they stay
  // outside the gate and would receive the intro again on every subsequent run.
  //
  // Only for recipients Twilio accepted. A failed send did not introduce anyone, and
  // marking it would quietly promote them into the eligible audience having never
  // heard from the club.
  if (incompleteConsent) {
    const introduced = results
      .filter((r) => !r.error && r.personId)
      .map((r) => r.personId as string)

    if (introduced.length) {
      await db
        .from('people')
        .update({ intro_sent_at: new Date().toISOString() })
        .in('id', introduced)
        // Never overwrite an earlier introduction — the first one is the one that
        // established consent, and its date is the one that matters.
        .is('intro_sent_at', null)
    }
  }

  const failed = results.filter((r) => r.error).length
  await db
    .from('messages')
    .update({
      // "sent" means every recipient was accepted. Partial failure is called out
      // rather than rounded up to success.
      status: failed === results.length ? 'failed' : 'sent',
      sent_at: new Date().toISOString(),
    })
    .eq('id', messageId)

  return { messageId, sent: results.length - failed, failed }
}
