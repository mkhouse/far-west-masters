/**
 * Season standings, from the results stored in the database.
 *
 * The arithmetic is the engine's (results-engine/src/seasonStandings.ts),
 * verified end to end by `npm run season`: built from ACE's race files, it
 * reproduces every total, rank, start, finish and per-race cell ACE published
 * for 2025 and 2026. This file only decides what goes in and shapes what comes
 * out; `recalculateStandings` is the one function that touches the database.
 */

import 'server-only'
import {
  seasonStandings,
  type Publication,
  type StandingRow,
  type StandingsRace,
  type StandingsResult,
} from '@fwm/results-engine/seasonStandings'
import { fetchAll } from '@/lib/fetch-all'
import { supabaseAdmin } from '@/lib/supabase/admin'

export interface ResultRecord {
  race_id: string
  person_id: string | null
  competitor_name: string
  gender: 'M' | 'F'
  age_class: string
  is_open_class: boolean
  total_seconds: number | string | null
  total_display: string | null
  class_rank: number | null
  class_points: number | null
  open_rank: number | null
  open_class_points: number | null
  status: Publication
}

/**
 * Which publication each race counts from: official once ACE's file is in,
 * else preliminary, else the race is not in the standings yet.
 */
export function pickPublications(
  raceIds: string[],
  rows: Array<{ race_id: string; status: Publication }>
): Map<string, Publication> {
  const has = new Map<string, Set<Publication>>()
  for (const r of rows) {
    const set = has.get(r.race_id) ?? new Set<Publication>()
    set.add(r.status)
    has.set(r.race_id, set)
  }
  const out = new Map<string, Publication>()
  for (const id of raceIds) {
    const set = has.get(id)
    if (set?.has('official')) out.set(id, 'official')
    else if (set?.has('preliminary')) out.set(id, 'preliminary')
  }
  return out
}

/** A stored row's finish status, from what the import wrote. */
export function statusOf(r: Pick<ResultRecord, 'total_seconds' | 'total_display'>): StandingsResult['status'] {
  if (r.total_seconds !== null) return null
  const s = (r.total_display ?? '').toUpperCase()
  if (s.startsWith('DS') || s.startsWith('DQ')) return 'DSQ'
  if (s.startsWith('DNS')) return 'DNS'
  return 'DNF'
}

/** Engine input from the season's counting races and their stored results. */
export function standingsInput(
  races: Array<{ id: string }>,
  rows: ResultRecord[]
): { races: StandingsRace[]; results: StandingsResult[] } {
  const picked = pickPublications(
    races.map((r) => r.id),
    rows
  )
  const standingsRaces = races
    .filter((r) => picked.has(r.id))
    .map((r, index) => ({ raceId: r.id, index, publication: picked.get(r.id)! }))
  const results = rows
    .filter((r) => picked.get(r.race_id) === r.status)
    .map(
      (r): StandingsResult => ({
        raceId: r.race_id,
        personId: r.person_id,
        competitorName: r.competitor_name,
        gender: r.gender,
        ageClass: r.age_class,
        isOpenClass: r.is_open_class,
        status: statusOf(r),
        classRank: r.class_rank,
        classPoints: r.class_points,
        openRank: r.open_rank,
        openClassPoints: r.open_class_points,
      })
    )
  return { races: standingsRaces, results }
}

/** The shape `replace_season_standings` reads. */
export function toDatabaseStandings(rows: StandingRow[]) {
  return rows.map((r) => ({
    person_id: r.personId,
    competitor_name: r.competitorName,
    age_class: r.ageClass,
    gender: r.gender,
    is_open_class: r.isOpenClass,
    total_points: r.totalPoints,
    starts: r.starts,
    finishes: r.finishes,
    class_rank: r.classRank,
    elected_open_mid_season: r.electedOpenMidSeason,
    provisional: r.provisional,
    entries: r.entries.map((e) => ({
      race_id: e.raceId,
      class_points: r.isOpenClass ? null : e.points,
      class_rank: r.isOpenClass ? null : e.rank,
      open_class_points: r.isOpenClass ? e.points : null,
      open_class_rank: r.isOpenClass ? e.rank : null,
      result: e.result,
      counted: e.counted,
      publication: e.publication,
    })),
  }))
}

export interface RecalcResult {
  ok: boolean
  error?: string
  problems?: string[]
  standings?: number
  provisional?: number
}

/**
 * Recalculate and store a season's standings.
 *
 * Refuses rather than writes when the season has no verified rules, or when
 * two racers cannot be told apart — a wrong standing is worse than a stale one,
 * and the stale one is still there.
 */
export async function recalculateStandings(seasonId: string): Promise<RecalcResult> {
  const db = supabaseAdmin()
  const { data: season } = await db
    .from('seasons')
    .select('id, best_n, rules_verified')
    .eq('id', seasonId)
    .maybeSingle()
  if (!season) return { ok: false, error: 'No such season.' }
  if (!season.rules_verified || !(season.best_n > 0)) {
    return { ok: false, error: 'The season’s scoring rules are not set, so standings cannot be calculated.' }
  }

  // Schedule order: date, then name, which carries "(1 of 2)".
  const { data: races } = await db
    .from('races')
    .select('id, date, name')
    .eq('season_id', seasonId)
    .eq('counts_toward_standings', true)
    .neq('status', 'canceled')
    .order('date')
    .order('name')
  const raceList = (races ?? []) as Array<{ id: string }>

  // Paged: a season of both publications is more rows than one request returns,
  // and the rest would be missing without an error. See lib/fetch-all.ts.
  const rows = raceList.length
    ? await fetchAll<ResultRecord>((from, to) =>
        db
          .from('results')
          .select(
            'race_id, person_id, competitor_name, gender, age_class, is_open_class, total_seconds, ' +
              'total_display, class_rank, class_points, open_rank, open_class_points, status'
          )
          .in(
            'race_id',
            raceList.map((r) => r.id)
          )
          .order('id')
          .range(from, to)
      )
    : []

  const input = standingsInput(raceList, rows)
  const computed = seasonStandings(input.races, input.results, season.best_n)
  if (computed.problems.length) {
    return { ok: false, error: 'Standings were not recalculated.', problems: computed.problems }
  }

  const { data, error: rpcError } = await db.rpc('replace_season_standings', {
    p_season_id: seasonId,
    p_rows: toDatabaseStandings(computed.rows),
  })
  if (rpcError) return { ok: false, error: rpcError.message }

  return {
    ok: true,
    standings: (data as { standings: number } | null)?.standings ?? computed.rows.length,
    provisional: computed.rows.filter((r) => r.provisional).length,
  }
}

/**
 * Recalculate the standings of the season a race belongs to, after an import.
 * Returns the line the import screen shows; never throws, because the import
 * itself has already succeeded and must not look as if it failed.
 */
export async function recalculateAfterImport(raceId: string): Promise<string> {
  try {
    const { data: race } = await supabaseAdmin()
      .from('races')
      .select('season_id')
      .eq('id', raceId)
      .maybeSingle()
    if (!race) return 'Standings were not recalculated: the race was not found.'
    const r = await recalculateStandings(race.season_id)
    if (!r.ok) {
      return `Standings were NOT recalculated: ${[r.error, ...(r.problems ?? [])].join(' ')}`
    }
    return r.provisional
      ? `Standings recalculated (${r.standings} rows, ${r.provisional} provisional).`
      : `Standings recalculated (${r.standings} rows).`
  } catch (e) {
    return `Standings were NOT recalculated: ${e instanceof Error ? e.message : String(e)}`
  }
}
