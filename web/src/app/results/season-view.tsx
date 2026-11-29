import Link from 'next/link'
import { pacificDate } from '@/lib/race-weekends'
import { raceState, raceTitle, shortDate, type RaceState } from '@/lib/public-format'
import { getRaces, seasonsWithResults, type PublicSeason } from '@/lib/public-results'

const STATE: Record<RaceState, { label: string; className: string }> = {
  official: { label: 'Official', className: 'text-fwm-teal-text' },
  preliminary: { label: 'Preliminary', className: 'text-fwm-amber-text' },
  awaiting: { label: 'Results to come', className: 'text-neutral-600' },
  upcoming: { label: 'Upcoming', className: 'text-neutral-600' },
  canceled: { label: 'Canceled', className: 'text-neutral-600' },
}

/** One season's races. Shared by /results (the current season) and /results/<season>. */
export async function SeasonView({ season }: { season: PublicSeason }) {
  const [races, seasons] = await Promise.all([getRaces(season.id), seasonsWithResults()])
  const today = pacificDate()
  const hasResults = races.some((r) => r.status === 'official' || r.status === 'preliminary')
  const others = seasons.filter((s) => s.id !== season.id)

  return (
    <>
      <h1 className="text-2xl font-semibold">{season.name} season</h1>

      {hasResults && (
        <p className="mt-3">
          <Link
            href={`/results/${season.name}/standings`}
            className="inline-block rounded-md bg-fwm-navy px-4 py-2 text-sm font-medium text-background"
          >
            Season standings
          </Link>
        </p>
      )}

      {races.length === 0 ? (
        <p className="mt-6 text-neutral-600">The schedule for this season is not here yet.</p>
      ) : (
        <ul className="mt-6 divide-y divide-neutral-200 dark:divide-neutral-800">
          {races.map((race) => {
            const state = raceState(race, today)
            const line = (
              <span className="flex items-baseline justify-between gap-4 py-3">
                <span className="min-w-0">
                  <span
                    className={
                      'block font-medium ' +
                      (state === 'canceled' ? 'text-neutral-600 line-through' : '')
                    }
                  >
                    {raceTitle(race.name)}
                  </span>
                  <span className="block text-sm text-neutral-600 dark:text-neutral-400">
                    {shortDate(race.date)}
                    {race.venue ? ` · ${race.venue}` : ''}
                    {race.counts_toward_standings ? '' : ' · not counted in standings'}
                  </span>
                </span>
                <span className={`shrink-0 text-sm ${STATE[state].className}`}>{STATE[state].label}</span>
              </span>
            )
            return (
              <li key={race.id}>
                {state === 'official' || state === 'preliminary' ? (
                  <Link href={`/results/${season.name}/${race.slug}`} className="block text-fwm-navy">
                    {line}
                  </Link>
                ) : (
                  line
                )}
              </li>
            )
          })}
        </ul>
      )}

      {others.length > 0 && (
        <nav className="mt-8 text-sm" aria-label="Other seasons">
          <h2 className="font-medium">Other seasons</h2>
          <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
            {others.map((s) => (
              <li key={s.id}>
                <Link href={`/results/${s.name}`} className="text-fwm-navy underline">
                  {s.name}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </>
  )
}
