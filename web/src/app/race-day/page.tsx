/**
 * Race day messaging: the only page a race-day account can open.
 *
 * Says why when there is nothing to text, because a page that is blank most of the year
 * would otherwise look broken to somebody who has never seen it work.
 */

import { requireAppUser } from '@/lib/auth'
import { raceDay, raceDayChoices } from '@/lib/race-day'
import { loadWeekendRaces } from '@/lib/race-weekend-data'
import { pacificDate, validPreviewDate, weekendTitle } from '@/lib/race-weekends'
import { additionsLength } from '@/lib/sms/segments'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { RaceDayForm } from './race-day-form'

export default async function RaceDayPage({
  searchParams,
}: {
  searchParams: Promise<{ preview?: string }>
}) {
  const me = await requireAppUser('race_day')

  // Only an admin looking through this role, who cannot send. Never an official.
  const preview = me.viewingAs ? validPreviewDate((await searchParams).preview) : null
  const today = preview ?? pacificDate()
  const day = raceDay(await loadWeekendRaces(), today)

  const { data: settings } = await supabaseAdmin()
    .from('app_settings')
    .select('key, value')
    .in('key', ['sms_optout_text', 'sms_default_reply_notice', 'sms_max_segments'])
  const setting = (key: string, otherwise: string) =>
    (settings?.find((s) => s.key === key)?.value as string | undefined) ?? otherwise

  return (
    <main className="mx-auto w-full max-w-xl px-6 py-10">
      <h1 className="text-xl font-semibold">Race day messaging</h1>

      {preview && (
        <p className="mt-4 rounded-r-lg border-l-[3px] border-fwm-amber bg-fwm-amber/10 px-4 py-3 text-sm">
          Previewing {preview}. Nothing can be sent.
        </p>
      )}

      {day.open ? (
        // A card on the amber wash: the same tool as Quick compose on /messages.
        <section className="mt-6 rounded-lg border border-fwm-amber/30 bg-fwm-amber/10 px-4 py-4 sm:px-5">
          <h2 className="font-semibold text-fwm-amber-text">{weekendTitle(day.weekend)}</h2>
          <RaceDayForm
            choices={raceDayChoices(day.weekend)}
            appendedLength={additionsLength('', {
              replyNotice: setting('sms_default_reply_notice', 'Replies not monitored.'),
              optOutText: setting('sms_optout_text', 'Text STOP to stop'),
            })}
            maxSegments={parseInt(setting('sms_max_segments', '3'), 10)}
          />
        </section>
      ) : (
        <p className="mt-6 rounded-lg border border-neutral-200 bg-surface p-5 dark:border-neutral-800">
          {day.reason}
        </p>
      )}
    </main>
  )
}
