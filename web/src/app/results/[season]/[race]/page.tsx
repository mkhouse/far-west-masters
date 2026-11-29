import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { groupResults, raceTitle, shortDate } from '@/lib/public-format'
import { getRace, getResults, getSeason } from '@/lib/public-results'

type Props = { params: Promise<{ season: string; race: string }> }

async function load(params: Props['params']) {
  const { season: seasonName, race: slug } = await params
  const season = await getSeason(seasonName)
  const race = season && (await getRace(season.id, slug))
  return season && race ? { season, race } : null
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const found = await load(params)
  return { title: found ? found.race.name : 'Results' }
}

export default async function RacePage({ params }: Props) {
  const found = await load(params)
  if (!found) notFound()
  const { season, race } = found
  const published = race.status === 'official' || race.status === 'preliminary'
  const groups = published ? groupResults(await getResults(race.id, race.status as 'official' | 'preliminary')) : []
  // Super-G and downhill have one run, and no run columns.
  const twoRuns = groups.some((g) => g.lines.some((l) => l.run2))

  return (
    <>
      <p className="text-sm">
        <Link href={`/results/${season.name}`} className="text-fwm-navy underline">
          &larr; {season.name}
        </Link>
      </p>
      <h1 className="mt-2 text-2xl font-semibold">{raceTitle(race.name)}</h1>
      <p className="mt-1 text-neutral-600 dark:text-neutral-400">
        {shortDate(race.date)}, {race.date.slice(0, 4)}
        {race.venue ? ` · ${race.venue}` : ''}
        {race.status === 'official' && <span className="text-fwm-teal-text"> · Official results</span>}
      </p>

      {race.status === 'preliminary' && (
        <div className="mt-4 rounded-r-lg border-l-[3px] border-fwm-amber bg-fwm-amber/10 px-4 py-3 text-sm">
          <p className="font-medium text-fwm-amber-text">Preliminary results</p>
          <p className="mt-1">
            Who raced may still change, and Open Class entries made after the start list closed
            are not shown yet. Race points can change by 0.01 in the official results.
          </p>
        </div>
      )}

      {!published && (
        <p className="mt-6 text-neutral-600">
          {race.status === 'canceled' ? 'This race was canceled.' : 'Results are not in yet.'}
        </p>
      )}
      {published && groups.length === 0 && (
        <p className="mt-6 text-neutral-600">Results are not in yet.</p>
      )}

      {groups.length > 1 && (
        <nav className="mt-5 flex flex-wrap gap-x-3 gap-y-1 text-sm" aria-label="Classes">
          {groups.map((g) => (
            <a key={g.key} href={`#${g.key}`} className="text-fwm-navy underline">
              {g.label.replace(/ \(.*/, '')}
            </a>
          ))}
        </nav>
      )}

      {groups.map((g) => (
        <section key={g.key} id={g.key} className="mt-8 scroll-mt-4">
          <h2 className="font-semibold">{g.label}</h2>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-neutral-600 dark:text-neutral-400">
                <tr className="border-b border-neutral-300 dark:border-neutral-700">
                  <th scope="col" className="w-10 py-1 pr-2 font-medium">Pl</th>
                  <th scope="col" className="py-1 pr-2 font-medium">Racer</th>
                  {twoRuns && (
                    <>
                      <th scope="col" className="hidden py-1 pr-3 text-right font-medium sm:table-cell">Run 1</th>
                      <th scope="col" className="hidden py-1 pr-3 text-right font-medium sm:table-cell">Run 2</th>
                    </>
                  )}
                  <th scope="col" className="py-1 pr-3 text-right font-medium">Time</th>
                  <th scope="col" className="hidden py-1 pr-3 text-right font-medium sm:table-cell">Race pts</th>
                  <th scope="col" className="py-1 text-right font-medium">Pts</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {g.lines.map((l) => (
                  <tr key={l.id} className="border-b border-neutral-200 align-baseline dark:border-neutral-800">
                    <td className="py-1.5 pr-2">{l.place}</td>
                    <td className="py-1.5 pr-2">
                      {l.name}
                      {l.ageClass && <span className="text-neutral-600 dark:text-neutral-400"> {l.ageClass}</span>}
                      {twoRuns && (l.run1 || l.run2) && (
                        <span className="block text-xs text-neutral-600 sm:hidden dark:text-neutral-400">
                          {[l.run1, l.run2].filter(Boolean).join(' + ')}
                        </span>
                      )}
                    </td>
                    {twoRuns && (
                      <>
                        <td className="hidden py-1.5 pr-3 text-right sm:table-cell">{l.run1}</td>
                        <td className="hidden py-1.5 pr-3 text-right sm:table-cell">{l.run2}</td>
                      </>
                    )}
                    <td className="py-1.5 pr-3 text-right font-medium">{l.total}</td>
                    <td className="hidden py-1.5 pr-3 text-right sm:table-cell">{l.racePoints}</td>
                    <td className="py-1.5 text-right">{l.classPoints}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </>
  )
}
