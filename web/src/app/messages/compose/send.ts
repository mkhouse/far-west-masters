'use server'

/**
 * Compose's Send button. Reads the form; lib/send-message.ts does everything that matters.
 */

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { redirectWithAlert } from '@/lib/alerts'
import { requireAppUser } from '@/lib/auth'
import type { AudienceKind } from '@/lib/audiences'
import { filterFromParams } from '@/lib/member-filters'
import { deliver, SendRefused } from '@/lib/send-message'

export async function sendMessage(formData: FormData) {
  const appUser = await requireAppUser()

  const body = String(formData.get('body') ?? '').trim()
  const kind = String(formData.get('audience_kind') ?? '') as AudienceKind
  const groupId = String(formData.get('group_id') ?? '') || undefined
  const series = String(formData.get('series') ?? '') || undefined
  // Comma-separated: a weekend selection is several races at once.
  const raceIds = String(formData.get('race_ids') ?? '')
    .split(',')
    .filter(Boolean)
  // Comma-separated, because a hand-picked audience can be one person or several.
  // Sorted so that the same set chosen in a different order is recognised as the
  // same audience by the duplicate guard below.
  const personIds = String(formData.get('person_ids') ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
  const category = String(formData.get('category') ?? 'general')
  const purpose = String(formData.get('purpose') ?? '').trim() || null
  const repliesMonitored = formData.get('replies_monitored') === 'on'
  const replyNotice = repliesMonitored
    ? null
    : String(formData.get('reply_notice') ?? '').trim() || null
  const replyPersonId = String(formData.get('reply_person_id') ?? '') || null

  // The filter that produced this audience, when the send came from the members
  // directory. Carried as parameters and re-resolved here rather than as a list of
  // people, so the browser still never decides who receives anything.
  const filter =
    kind === 'filtered'
      ? filterFromParams({
          membership: String(formData.get('f_membership') ?? ''),
          filter: String(formData.get('f_texting') ?? ''),
          missing: String(formData.get('f_missing') ?? ''),
          q: String(formData.get('f_q') ?? ''),
          weekend: String(formData.get('f_weekend') ?? ''),
        })
      : undefined

  let result: Awaited<ReturnType<typeof deliver>>
  try {
    result = await deliver(appUser, {
      body, kind, groupId, series, raceIds, personIds, filter,
      category, purpose, repliesMonitored, replyNotice, replyPersonId,
    })
  } catch (e) {
    if (e instanceof SendRefused) {
      return redirectWithAlert('/messages/compose', e.message)
    }
    throw e
  }

  // --- refresh the "waiting" badge in the header ---
  //
  // The badge lives in the root layout, and a redirect from a server action reuses
  // the cached layout rather than re-rendering it. Without this, sending the intro
  // texts leaves the header still claiming people are waiting — on the very screen
  // that just stopped it being true, which reads as the send not having worked.
  //
  // Scoped to the layout rather than a page, because that is where the header is;
  // revalidating '/messages' alone refreshes the content under a stale header.
  revalidatePath('/', 'layout')

  redirect(`/messages/${result.messageId}?sent=${result.sent}&failed=${result.failed}`)
}
