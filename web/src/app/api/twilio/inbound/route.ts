/**
 * Inbound SMS webhook.
 *
 * Replaces the Studio "Autoresponder" flow, which replies to everything with the
 * same "we cannot respond" message. This routes each reply to whoever should answer
 * it, based on the message it appears to be answering.
 *
 * Twilio configuration: Phone Numbers → the FWM number → Messaging → "A message
 * comes in" → Webhook, POST, this URL.
 *
 * Everything here is defensive about one thing above all: **STOP must always work**.
 * Twilio handles opt-out itself before this endpoint is reached, but the suppression
 * is recorded here too, so our own sends honour it even if Twilio's list and our
 * database ever diverge.
 */

import { NextResponse, type NextRequest } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { sendOne, twilioConfig } from '@/lib/sms/twilio'
import { keyword } from '@/lib/sms/keywords'
import { verifyTwilioSignature } from '@/lib/sms/webhook'

/** Twilio expects TwiML. An empty response means "say nothing back". */
function twiml(message?: string) {
  const body = message
    ? `<Response><Message>${message.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]!)}</Message></Response>`
    : '<Response></Response>'
  return new NextResponse(body, {
    status: 200,
    headers: { 'Content-Type': 'text/xml' },
  })
}

export async function POST(request: NextRequest) {
  const form = await request.formData()
  const params: Record<string, string> = {}
  for (const [k, v] of form.entries()) params[k] = String(v)

  // Without this the endpoint is a public API for writing into the messages log and
  // triggering forwarded texts to officers. The signature check is the only thing
  // standing between that and the open internet.
  if (!verifyTwilioSignature(request, '/api/twilio/inbound', params)) {
    return new NextResponse('Invalid signature', { status: 403 })
  }

  const from = params.From ?? ''
  const body = (params.Body ?? '').trim()
  const sid = params.MessageSid ?? null

  const db = supabaseAdmin()

  // Who is this? Unknown numbers are still recorded — a reply from someone we
  // cannot identify is exactly the kind of thing that needs a human to look at.
  //
  // Everybody on this number: nothing stops two people sharing one, and a STOP from it
  // is a STOP for both.
  const { data: onThisNumber } = await db
    .from('people')
    .select('id, first_name, last_name, opted_out_at')
    .eq('phone', from)

  const people = onThisNumber ?? []
  // Null when it could be either of them.
  const personId = people.length === 1 ? (people[0].id as string) : null

  // The most recent message sent to this number determines where a reply goes.
  // Best-effort by design: someone replying days later, after a newer message, will
  // route to the newer one. In practice replies arrive within hours.
  const { data: lastSend } = await db
    .from('message_recipients')
    .select('message_id, messages(replies_monitored, reply_forward_to, reply_notice, purpose)')
    .eq('phone', from)
    .not('sent_at', 'is', null)
    .order('sent_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  const lastMessage = lastSend?.messages as unknown as
    | {
        replies_monitored: boolean
        reply_forward_to: string | null
        reply_notice: string | null
        purpose: string | null
      }
    | undefined

  const asked = keyword(body, people.some((p) => p.opted_out_at))

  // --- record the reply before doing anything with it ---
  const { data: inbound } = await db
    .from('inbound_messages')
    .insert({
      from_phone: from,
      person_id: personId,
      body,
      twilio_sid: sid,
      is_stop: asked === 'stop',
      in_reply_to_message_id: (lastSend?.message_id as string) ?? null,
    })
    .select('id')
    .single()

  // --- opt-out and opt-in ---
  //
  // By number rather than by who we found, so a failed lookup above cannot lose a STOP.
  if (asked === 'stop') {
    const { error } = await db
      .from('people')
      .update({ opted_out_at: new Date().toISOString() })
      .eq('phone', from)
    if (error) console.error('[inbound] STOP not recorded', error)
    // Twilio has already replied with its own confirmation and will block further
    // sends to this number. Saying nothing more avoids a duplicate message.
    return twiml()
  }

  if (asked === 'start' && people.length) {
    await db.from('people').update({ opted_out_at: null }).eq('phone', from)
    return twiml()
  }

  // --- an ordinary reply ---

  // Nobody is watching: log it, acknowledge once, and leave phones alone. The
  // acknowledgement is sent at most once per person per message, so somebody
  // texting three times does not get three replies.
  if (lastMessage && !lastMessage.replies_monitored) {
    const { count: alreadyAcked } = await db
      .from('inbound_messages')
      .select('*', { count: 'exact', head: true })
      .eq('from_phone', from)
      .eq('in_reply_to_message_id', lastSend!.message_id as string)
      .not('auto_replied_at', 'is', null)

    if (inbound) {
      await db
        .from('inbound_messages')
        .update({ forward_suppressed: true, auto_replied_at: new Date().toISOString() })
        .eq('id', inbound.id as string)
    }

    if ((alreadyAcked ?? 0) === 0) {
      return twiml(
        lastMessage.reply_notice ??
          'FWM is not monitoring replies to this message. Please contact membership@farwestmasters.org for help.'
      )
    }
    return twiml()
  }

  // Otherwise forward to whoever owns replies for that message, falling back to the
  // configured default.
  const forwardTo =
    lastMessage?.reply_forward_to ?? process.env.SMS_FORWARD_TO_NUMBER ?? null

  if (forwardTo) {
    const tw = twilioConfig()
    if (!('missing' in tw)) {
      // Name AND number.
      //
      // A forward arrives from the FWM number, not the member's, so without the
      // name the officer has no idea who is talking to them — and without the
      // number they cannot answer. Replying to the forward does not reach the
      // member; it comes back into this webhook. The number is what makes a reply
      // possible at all: the officer copies it and starts a normal conversation.
      //
      // Left in E.164 so phones recognise it as dialable and offer to call or text
      // it directly. The trade-off is that the conversation then continues outside
      // this system, so nothing after this point is logged, and the member ends up
      // holding that officer's personal number. A reply inbox in the app would fix
      // both; this is the version that works today.
      const who = people.length
        ? `${people.map((p) => `${p.first_name} ${p.last_name}`).join(' or ')} ${from}`
        : `unknown number ${from}`
      const context = lastMessage?.purpose ? ` (re: ${lastMessage.purpose})` : ''

      await sendOne(tw.config, forwardTo, `From ${who}${context}: ${body}`)

      if (inbound) {
        await db
          .from('inbound_messages')
          .update({ forwarded_to: forwardTo, forwarded_at: new Date().toISOString() })
          .eq('id', inbound.id as string)
      }
    }
  }

  // No automatic reply to the member: a real person will answer.
  return twiml()
}
