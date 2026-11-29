/**
 * The races on file for one season, grouped into weekends.
 *
 * What was imported, as opposed to the preview on the schedule screen, which shows only
 * what an import WOULD change. Cancelled races stay listed: "is it off?" is one of the
 * questions this answers. Callers check the sign-in.
 */

import { formatRaceDate } from '@/lib/races'
import { groupIntoWeekends, pacificDate, weekendLabel } from '@/lib/race-weekends'
import { supabaseAdmin } from '@/lib/supabase/admin'

const STATUS: Record<string, { label: string; className: string }> = {
  scheduled: { label: 'Scheduled', className: 'text-neutral-600' },
  preliminary: { label: 'Preliminary results', className: 'text-fwm-amber-text' },
  official: { label: 'Official results', className: 'text-fwm-teal-text' },
  canceled: { label: 'Canceled', className: 'text-neutral-600' },
}

export async function SavedSchedule({
  seasonId,
  seasonName,
  open = false,
}: {
  seasonId: string
  seasonName: string
  open?: boolean
}) {
  const { data, error } = await supabaseAdmin()
    .from('races')
    .select(
      'id, name, date, discipline, venue, status, counts_toward_standings, race_entries(count)'
    )
    .eq('season_id', seasonId)
    .order('date')
    .order('name')

  if (error) {
    return (
      <p className="mt-6 text-sm text-fwm-burgundy" role="alert">
        The saved schedule could not be read: {error.message}
      </p>
    )
  }

  const rows = data as unknown as Array<{
    id: string
    name: string
    date: string
    discipline: string
    venue: string | null
    status: string
    counts_toward_standings: boolean
    race_entries: Array<{ count: number }>
  }>
  const byId = new Map(rows.map((r) => [r.id, r]))
  const weekends = groupIntoWeekends(
    rows.map((r) => ({ ...r, eligiblePersonIds: [], entrantPersonIds: [] }))
  )
  const today = pacificDate()

  return (
    <details
      open={open}
      className="mt-6 rounded-lg border border-neutral-200 bg-surface dark:border-neutral-800"
    >
      <summary className="cursor-pointer px-4 py-3 font-medium text-fwm-navy">
        {seasonName} schedule on file{' '}
        <span className="font-normal text-neutral-600">
          · {rows.length} {rows.length === 1 ? 'race' : 'races'}
        </span>
      </summary>

      {rows.length === 0 ? (
        <p className="border-t border-neutral-200 px-4 py-3 text-sm text-neutral-600 dark:border-neutral-800">
          No races have been imported for this season.
        </p>
      ) : (
        weekends.map((w) => (
          <section
            key={w.firstDate}
            className="border-t border-neutral-200 px-4 py-3 dark:border-neutral-800"
          >
            <h3 className="text-sm font-medium">
              {weekendLabel(w)}
              {w.venues.length > 0 && ` · ${w.venues.join(' / ')}`}
              {w.lastDate < today && (
                <span className="font-normal text-neutral-600"> · past</span>
              )}
            </h3>
            <ul className="mt-1 divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
              {w.days
                .flatMap((d) => d.races)
                .map(({ id }) => {
                  const r = byId.get(id)!
                  const status = STATUS[r.status] ?? STATUS.scheduled
                  const entries = r.race_entries[0]?.count ?? 0
                  return (
                    <li key={id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-1.5">
                      <span className={r.status === 'canceled' ? 'line-through' : ''}>
                        {formatRaceDate(r.date)} · <strong>{r.discipline}</strong>
                        {w.venues.length > 1 && r.venue ? ` · ${r.venue}` : ''}
                      </span>
                      <span className="text-neutral-600">
                        {entries > 0 ? `${entries} entered` : 'no entries'}
                        {!r.counts_toward_standings && ' · not in standings'} ·{' '}
                        <span className={status.className}>{status.label}</span>
                      </span>
                    </li>
                  )
                })}
            </ul>
          </section>
        ))
      )}
    </details>
  )
}
