'use server'

/**
 * The one thing a race-day account can do.
 *
 * What the page offered is not trusted: that somebody races today, and that every race is
 * in that weekend, are worked out again here. Everything after that is the same send as
 * Compose — consent, limits, duplicate check, log.
 */

import { requireAppUser } from '@/lib/auth'
import { mayText, raceDay } from '@/lib/race-day'
import { loadWeekendRaces } from '@/lib/race-weekend-data'
import { pacificDate } from '@/lib/race-weekends'
import { deliver, SendRefused } from '@/lib/send-message'
import { supabaseAdmin } from '@/lib/supabase/admin'

export type SendState = { ok: boolean; message: string } | null

export async function sendRaceDayText(_: SendState, form: FormData): Promise<SendState> {
  const me = await requireAppUser('race_day')

  const raceIds = String(form.get('race_ids') ?? '')
    .split(',')
    .filter(Boolean)
  const day = raceDay(await loadWeekendRaces(), pacificDate())

  // Not while viewing: deliver refuses that itself, and it says the more useful thing.
  if (!me.viewingAs && !day.open) return { ok: false, message: day.reason }
  if (!me.viewingAs && !mayText(day, raceIds)) {
    return { ok: false, message: 'Choose who to text. Nothing was sent.' }
  }

  const { data: setting } = await supabaseAdmin()
    .from('app_settings')
    .select('value')
    .eq('key', 'sms_default_reply_notice')
    .maybeSingle()

  try {
    const { sent, failed } = await deliver(me, {
      body: String(form.get('body') ?? '').trim(),
      kind: 'race',
      raceIds,
      category: 'race',
      purpose: 'Race day text',
      repliesMonitored: false,
      replyNotice: (setting?.value as string | undefined) ?? 'Replies not monitored.',
      replyPersonId: null,
    })
    return {
      ok: failed === 0,
      message: `Sent to ${sent} ${sent === 1 ? 'person' : 'people'}.${
        failed > 0 ? ` ${failed} could not be sent.` : ''
      }`,
    }
  } catch (e) {
    if (e instanceof SendRefused) return { ok: false, message: e.message }
    throw e
  }
}
