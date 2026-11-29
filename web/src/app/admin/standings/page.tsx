/**
 * Season standings, for officers.
 *
 * Read from the `standings` table, which is recalculated after every import
 * and by the button here. Official results count where ACE's file is in;
 * otherwise the preliminary results do, and the row says provisional.
 *
 * Not the public page — that is a later slice, and it should not be built by
 * restyling this one: this shows the working (counted races, provisional
 * marks, award eligibility) an officer needs and a racer does not.
 */

import Link from 'next/link'
import { requireAppUser } from '@/lib/auth'
import { fetchAll } from '@/lib/fetch-all'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { bestNDrifted, bestNFor } from '@/lib/season-rules'
import { RecalculateButton } from './recalculate-button'

interface StandingRecord {
  id: string
  competitor_name: string
  age_class: string
  gender: 'M' | 'F'
  is_open_class: boolean
  total_points: number
  starts: number
  finishes: number
  class_rank: string | null
  elected_open_mid_season: boolean
  provisional: boolean
  updated_at: string
}

interface EntryRecord {
  standing_id: string
  race_id: string
  class_points: number | null
  open_class_points: number | null
  result: string | null
  counted: boolean
  publication: 'preliminary' | 'official' | null
}

/** Men before women, age classes in number order, Open after each gender's ages. */
function groupOrder(g: string): [number, number, number] {
  const gender = g.startsWith('F') ? 1 : 0
  if (g.endsWith('Open')) return [gender, 1, 0]
  return [gender, 0, Number(g.slice(1)) || 0]
}

const groupLabel = (g: string) =>
  g.endsWith('Open')
    ? `${g.startsWith('F') ? 'Women' : 'Men'} Open Class`
    : `${g.startsWith('F') ? 'Women' : 'Men'} Class ${g.slice(1)}`

export default async function StandingsPage() {
  const appUser = await requireAppUser()
  const db = supabaseAdmin()

  const { data: season } = await db
    .from('seasons')
    .select('id, name, best_n, min_starts_for_award, rules_verified')
    .eq('active', true)
    .maybeSingle()

  if (!season) {
    return (
      <main className="mx-auto max-w-5xl px-6 py-12 text-sm text-neutral-600">No active season.</main>
    )
  }

  const { data: raceRows } = await db
    .from('races')
    .select('id, date, name, venue, discipline, status')
    .eq('season_id', season.id)
    .eq('counts_toward_standings', true)
    .neq('status', 'canceled')
    .order('date')
    .order('name')
  const races = (raceRows ?? []) as Array<{
    id: string
    date: string
    name: string
    venue: string | null
    discipline: string
    status: string
  }>

  const standings = await fetchAll<StandingRecord>((from, to) =>
    db
      .from('standings')
      .select(
        'id, competitor_name, age_class, gender, is_open_class, total_points, starts, finishes, ' +
          'class_rank, elected_open_mid_season, provisional, updated_at'
      )
      .eq('season_id', season.id)
      .order('id')
      .range(from, to)
  )

  // Paged, and by race rather than by standing: a full season has over 1,700
  // entries, which is more than one request returns.
  const entryRows = races.length
    ? await fetchAll<EntryRecord>((from, to) =>
        db
          .from('standing_entries')
          .select('standing_id, race_id, class_points, open_class_points, result, counted, publication')
          .in(
            'race_id',
            races.map((r) => r.id)
          )
          .order('id')
          .range(from, to)
      )
    : []
  const entries = new Map<string, Map<string, EntryRecord>>()
  for (const e of entryRows) {
    const m = entries.get(e.standing_id) ?? new Map<string, EntryRecord>()
    m.set(e.race_id, e)
    entries.set(e.standing_id, m)
  }

  // Which races are in the standings, and from what.
  const publicationOf = new Map<string, 'preliminary' | 'official'>()
  for (const e of entryRows) {
    if (e.publication) publicationOf.set(e.race_id, e.publication)
  }
  const scored = races.filter((r) => publicationOf.has(r.id))
  const provisionalRaces = scored.filter((r) => publicationOf.get(r.id) === 'preliminary')

  const groups = new Map<string, StandingRecord[]>()
  for (const s of standings) {
    const key = s.is_open_class ? `${s.gender}Open` : s.age_class
    groups.set(key, [...(groups.get(key) ?? []), s])
  }
  const orderedGroups = [...groups.keys()].sort((a, b) => {
    const x = groupOrder(a)
    const y = groupOrder(b)
    return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]
  })
  const rankValue = (r: string | null) => parseInt(r ?? '', 10) || 9999

  const lastUpdated = standings.reduce((m, s) => (s.updated_at > m ? s.updated_at : m), '')
  const drifted = bestNDrifted(season.best_n, races.length)

  return (
    <main className="mx-auto max-w-6xl px-6 py-12">
      <p className="text-sm">
        <Link href="/admin" className="text-neutral-600 underline">
          &larr; Admin
        </Link>
      </p>

      <h1 className="mt-4 text-xl font-semibold">Standings · {season.name}</h1>
      <p className="mt-1 text-sm text-neutral-600">
        Best {season.best_n} of {races.length} counting races. Recalculated after every import
        {lastUpdated ? `; last ${new Date(lastUpdated).toLocaleString('en-US', { timeZone: 'America/Los_Angeles' })}` : ''}.
        Official results count where ACE&rsquo;s file is in, preliminary results otherwise.
      </p>

      {drifted && (
        <div className="mt-4 rounded-r-lg border-l-[3px] border-fwm-amber bg-fwm-amber/10 px-4 py-3 text-sm">
          <p className="font-medium text-fwm-amber-text">Best-N may be out of date</p>
          <p className="mt-1 text-neutral-700 dark:text-neutral-300">
            The season is set to best {season.best_n}, but {races.length} races now count, which
            the club&rsquo;s 75% rule makes best {bestNFor(races.length)}.{' '}
            {appUser.role === 'admin' ? (
              <>
                Check it on{' '}
                <Link href="/admin/season" className="text-fwm-navy underline">
                  Season setup
                </Link>
                .
              </>
            ) : (
              'Ask an admin to check it.'
            )}
          </p>
        </div>
      )}

      {provisionalRaces.length > 0 && (
        <div className="mt-4 rounded-r-lg border-l-[3px] border-fwm-amber bg-fwm-amber/10 px-4 py-3 text-sm">
          <p className="font-medium text-fwm-amber-text">
            Provisional: {provisionalRaces.length} race{provisionalRaces.length === 1 ? '' : 's'} counted
            from preliminary results
          </p>
          <p className="mt-1 text-neutral-700 dark:text-neutral-300">
            {provisionalRaces.map((r) => r.name).join('; ')}. These totals change when ACE&rsquo;s
            official files are imported.
          </p>
        </div>
      )}

      <RecalculateButton seasonId={season.id} />

      {standings.length === 0 ? (
        <p className="mt-6 text-sm text-neutral-600">
          No standings yet — they appear after the first race&rsquo;s results are imported on{' '}
          <Link href="/admin/results" className="text-fwm-navy underline">
            Results
          </Link>
          .
        </p>
      ) : (
        orderedGroups.map((g) => (
          <section key={g} className="mt-8">
            <h2 className="text-sm font-semibold">{groupLabel(g)}</h2>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-neutral-600">
                  <tr className="border-b border-neutral-200 dark:border-neutral-800">
                    <th className="py-1 pr-3 font-medium">Rank</th>
                    <th className="py-1 pr-3 font-medium">Racer</th>
                    <th className="py-1 pr-3 font-medium">Points</th>
                    <th className="py-1 pr-3 font-medium" title="Starts">St</th>
                    <th className="py-1 pr-3 font-medium" title="Finishes">Fn</th>
                    {scored.map((r, i) => (
                      <th
                        key={r.id}
                        className="py-1 pr-2 text-right font-medium tabular-nums"
                        title={`${r.name}${publicationOf.get(r.id) === 'preliminary' ? ' — preliminary' : ''}`}
                      >
                        {i + 1}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[...groups.get(g)!]
                    .sort((a, b) => rankValue(a.class_rank) - rankValue(b.class_rank))
                    .map((s) => (
                      <tr key={s.id} className="border-b border-neutral-100 dark:border-neutral-900">
                        <td className="py-1 pr-3 tabular-nums">{s.class_rank}</td>
                        <td className="py-1 pr-3">
                          {s.competitor_name}
                          {s.elected_open_mid_season && (
                            <span title="Elected Open Class part-way through the season"> *</span>
                          )}
                          {s.starts < season.min_starts_for_award && (
                            <span
                              className="text-neutral-500"
                              title={`Fewer than ${season.min_starts_for_award} starts — not yet eligible for a season award`}
                            >
                              {' '}
                              · {s.starts}/{season.min_starts_for_award} starts
                            </span>
                          )}
                        </td>
                        <td className="py-1 pr-3 tabular-nums">
                          {s.total_points}
                          {s.provisional && <span className="text-fwm-amber-text" title="Includes preliminary results"> p</span>}
                        </td>
                        <td className="py-1 pr-3 tabular-nums">{s.starts}</td>
                        <td className="py-1 pr-3 tabular-nums">{s.finishes}</td>
                        {scored.map((r) => {
                          const e = entries.get(s.id)?.get(r.id)
                          const pts = e ? (s.is_open_class ? e.open_class_points : e.class_points) : null
                          return (
                            <td
                              key={r.id}
                              className={
                                'py-1 pr-2 text-right tabular-nums ' +
                                (e?.counted ? 'font-semibold' : 'text-neutral-500')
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
        ))
      )}

      {scored.length > 0 && (
        <ol className="mt-8 list-decimal space-y-0.5 pl-5 text-sm text-neutral-600">
          {scored.map((r) => (
            <li key={r.id}>
              {r.date} · {r.name}
              {publicationOf.get(r.id) === 'preliminary' && (
                <span className="text-fwm-amber-text"> · preliminary</span>
              )}
            </li>
          ))}
        </ol>
      )}

      <p className="mt-6 text-sm text-neutral-600">
        Bold points are among the best {season.best_n} that make up the total. * means the racer
        elected Open Class part-way through the season and has a row in both groups. The award
        minimum of {season.min_starts_for_award} starts is shown as stated; the waiver for racers 70
        and over is a committee decision this page does not apply.
      </p>
    </main>
  )
}
