// Not in the schedule's actions file: everything exported from a 'use server' file can
// be called from a browser, and this checks nobody's grant. Its callers do.
import 'server-only'

import { fetchAll } from '@/lib/fetch-all'
import { supabaseAdmin } from '@/lib/supabase/admin'
import type { ExistingRace } from '@/lib/schedule-import'

/** Races already on file for a season, with whether each carries results. */
export async function existingRacesFor(seasonId: string): Promise<ExistingRace[]> {
  const db = supabaseAdmin()

  // Shape declared explicitly, the same as the groups page: a select built from a
  // concatenated string defeats Supabase's inferred types, and an unchecked `any`
  // here would hide a genuine mistake in the column list.
  interface RaceRow {
    id: string
    date: string
    discipline: ExistingRace['discipline']
    venue: string | null
    name: string
    status: string
    counts_toward_standings: boolean
    live_timing_id: number | null
    usssa_race_code: string | null
    notes: string | null
  }

  const { data } = await db
    .from('races')
    .select(
      'id, date, discipline, venue, name, status, counts_toward_standings, ' +
        'live_timing_id, usssa_race_code, notes'
    )
    .eq('season_id', seasonId)

  const races = (data ?? []) as unknown as RaceRow[]
  if (!races.length) return []

  // Which of them have results. One query rather than one per race, and it decides
  // whether a change is applied or held for a decision — so it is worth getting from
  // the database rather than inferring from the race's status.
  // Paged: a full season is more rows than one request returns, and a race whose
  // rows fell past the cap would look as if it had none — and be overwritten.
  const withResults = await fetchAll<{ race_id: string }>((from, to) =>
    db
      .from('results')
      .select('race_id')
      .in(
        'race_id',
        races.map((r) => r.id)
      )
      .order('id')
      .range(from, to)
  )

  const hasResults = new Set(withResults.map((r) => r.race_id))

  return races.map((r) => ({
    id: r.id,
    date: r.date,
    discipline: r.discipline,
    venue: r.venue,
    name: r.name,
    status: r.status,
    countsTowardStandings: r.counts_toward_standings,
    liveTimingId: r.live_timing_id,
    usssaRaceCode: r.usssa_race_code,
    notes: r.notes,
    hasResults: hasResults.has(r.id),
  }))
}
