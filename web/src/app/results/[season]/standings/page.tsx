import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { compareGroups, groupKey, groupLabel, raceTitle, shortDate, standingRank } from '@/lib/public-format'
import { getRaces, getSeason, getStandings, type PublicEntry, type PublicStanding } from '@/lib/public-results'

type Props = { params: Promise<{ season: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: `${(await params).season} standings` }
}

export default async function StandingsPage({ params }: Props) {
  const season = await getSeason((await params).season)
  if (!season) notFound()

  const races = (await getRaces(season.id)).filter(
    (r) => r.counts_toward_standings && r.status !== 'canceled'
  )
  const { standings, entries } = await getStandings(season.id, races.map((r) => r.id))

  const byStanding = new Map<string, Map<string, PublicEntry>>()
  const publication = new Map<string, string>()
  for (const e of entries) {
    const m = byStanding.get(e.standing_id) ?? new Map<string, PublicEntry>()
    m.set(e.race_id, e)
    byStanding.set(e.standing_id, m)
    if (e.publication) publication.set(e.race_id, e.publication)
  }
  const scored = races.filter((r) => publication.has(r.id))
  const provisional = scored.filter((r) => publication.get(r.id) === 'preliminary')

  const groups = new Map<string, PublicStanding[]>()
  for (const s of standings) groups.set(groupKey(s), [...(groups.get(groupKey(s)) ?? []), s])
  const keys = [...groups.keys()].sort(compareGroups)

  return (
    <>
      <p className="text-sm">
        <Link href={`/results/${season.name}`} className="text-fwm-navy underline">
          &larr; {season.name}
        </Link>
      </p>
      <h1 className="mt-2 text-2xl font-semibold">{season.name} standings</h1>
      <p className="mt-1 text-neutral-600 dark:text-neutral-400">
        Each racer&rsquo;s best {season.best_n} results count. {scored.length} of {races.length} races
        scored so far.
      </p>

      {provisional.length > 0 && (
        <div className="mt-4 rounded-r-lg border-l-[3px] border-fwm-amber bg-fwm-amber/10 px-4 py-3 text-sm">
          <p className="font-medium text-fwm-amber-text">Provisional</p>
          <p className="mt-1">
            These totals include preliminary results and will change when the official results are
            in: {provisional.map((r) => raceTitle(r.name)).join('; ')}.
          </p>
        </div>
      )}

      {standings.length === 0 ? (
        <p className="mt-6 text-neutral-600">Standings appear after the first race is scored.</p>
      ) : (
        <>
          <nav className="mt-5 flex flex-wrap gap-x-3 gap-y-1 text-sm" aria-label="Classes">
            {keys.map((k) => (
              <a key={k} href={`#${k}`} className="text-fwm-navy underline">
                {groupLabel(k).replace(/ \(.*/, '')}
              </a>
            ))}
          </nav>

          {keys.map((k) => (
            <section key={k} id={k} className="mt-8 scroll-mt-4">
              <h2 className="font-semibold">{groupLabel(k)}</h2>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-neutral-600 dark:text-neutral-400">
                    <tr className="border-b border-neutral-300 dark:border-neutral-700">
                      <th scope="col" className="w-10 py-1 pr-2 font-medium">Pl</th>
                      <th scope="col" className="py-1 pr-3 font-medium">Racer</th>
                      <th scope="col" className="py-1 pr-3 text-right font-medium">Total</th>
                      <th scope="col" className="py-1 pr-3 text-right font-medium">Starts</th>
                      {scored.map((r, i) => (
                        <th
                          key={r.id}
                          scope="col"
                          title={`${raceTitle(r.name)}, ${shortDate(r.date)}`}
                          className="py-1 pr-2 text-right font-medium"
                        >
                          {i + 1}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="tabular-nums">
                    {[...groups.get(k)!]
                      .sort(
                        (a, b) =>
                          standingRank(a.class_rank) - standingRank(b.class_rank) ||
                          a.competitor_name.localeCompare(b.competitor_name)
                      )
                      .map((s) => (
                        <tr key={s.id} className="border-b border-neutral-200 dark:border-neutral-800">
                          <td className="py-1.5 pr-2">{s.class_rank}</td>
                          <td className="whitespace-nowrap py-1.5 pr-3">
                            {s.competitor_name}
                            {s.elected_open_mid_season && ' *'}
                          </td>
                          <td className="py-1.5 pr-3 text-right font-semibold">{s.total_points}</td>
                          <td className="py-1.5 pr-3 text-right">{s.starts}</td>
                          {scored.map((r) => {
                            const e = byStanding.get(s.id)?.get(r.id)
                            const pts = e && (s.is_open_class ? e.open_class_points : e.class_points)
                            return (
                              <td
                                key={r.id}
                                className={
                                  'py-1.5 pr-2 text-right ' +
                                  (e?.counted ? 'font-medium' : 'text-neutral-600 dark:text-neutral-400')
                                }
                              >
                                {e ? (pts ?? e.result ?? '') : ''}
                              </td>
                            )
                          })}
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}

          <section className="mt-10 text-sm text-neutral-600 dark:text-neutral-400">
            <h2 className="font-medium">Races, in column order</h2>
            <ol className="mt-1 list-decimal space-y-0.5 pl-6">
              {scored.map((r) => (
                <li key={r.id}>
                  <Link href={`/results/${season.name}/${r.slug}`} className="text-fwm-navy underline">
                    {raceTitle(r.name)}
                  </Link>
                  , {shortDate(r.date)}
                  {publication.get(r.id) === 'preliminary' && (
                    <span className="text-fwm-amber-text"> · preliminary</span>
                  )}
                </li>
              ))}
            </ol>
            <p className="mt-3">
              Bold points are the ones that count. * changed between an age class and Open Class
              during the season, and is listed in both.
            </p>
          </section>
        </>
      )}
    </>
  )
}
