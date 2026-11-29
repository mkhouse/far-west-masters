/**
 * What the public results pages read.
 *
 * Columns are always named: `anon` is granted columns, not tables (migration
 * 0037), so `select('*')` fails rather than quietly returning more.
 */
import 'server-only'

import { cache } from 'react'
import { fetchAll } from '@/lib/fetch-all'
import { supabasePublic } from '@/lib/supabase/public'
import type { PublicResult } from '@/lib/public-format'

export interface PublicSeason {
  id: string
  name: string
  year: number
  best_n: number
  active: boolean
}

export interface PublicRace {
  id: string
  name: string
  slug: string
  date: string
  venue: string | null
  discipline: string
  status: 'scheduled' | 'preliminary' | 'official' | 'canceled'
  counts_toward_standings: boolean
}

export interface PublicStanding {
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
}

export interface PublicEntry {
  id: string
  standing_id: string
  race_id: string
  class_points: number | null
  open_class_points: number | null
  result: string | null
  counted: boolean
  publication: 'preliminary' | 'official' | null
}

/** A failed read is an error page, never an empty results page. */
function must<T>({ data, error }: { data: unknown; error: { message: string } | null }): T {
  if (error) throw new Error(error.message)
  return data as T
}

export const getSeason = cache(async (name: string | null): Promise<PublicSeason | null> => {
  const q = supabasePublic().from('seasons').select('id, name, year, best_n, active')
  return must<PublicSeason | null>(
    await (name === null ? q.eq('active', true) : q.eq('name', name)).maybeSingle()
  )
})

/** Seasons with at least one race that has results, newest first. */
export async function seasonsWithResults(): Promise<PublicSeason[]> {
  const db = supabasePublic()
  const races = await fetchAll<{ season_id: string }>((from, to) =>
    db.from('races').select('id, season_id').in('status', ['preliminary', 'official']).order('id').range(from, to)
  )
  const ids = [...new Set(races.map((r) => r.season_id))]
  if (!ids.length) return []
  return must<PublicSeason[]>(
    await db.from('seasons').select('id, name, year, best_n, active').in('id', ids).order('year', { ascending: false })
  )
}

/** Schedule order: date, then name, which carries "(1 of 2)". */
export async function getRaces(seasonId: string): Promise<PublicRace[]> {
  return must<PublicRace[]>(
    await supabasePublic()
      .from('races')
      .select('id, name, slug, date, venue, discipline, status, counts_toward_standings')
      .eq('season_id', seasonId)
      .order('date')
      .order('name')
  )
}

export const getRace = cache(async (seasonId: string, slug: string): Promise<PublicRace | null> =>
  must<PublicRace | null>(
    await supabasePublic()
      .from('races')
      .select('id, name, slug, date, venue, discipline, status, counts_toward_standings')
      .eq('season_id', seasonId)
      .eq('slug', slug)
      .maybeSingle()
  )
)

/** A race's results, from the publication the race is at. */
export async function getResults(
  raceId: string,
  publication: 'preliminary' | 'official'
): Promise<PublicResult[]> {
  return fetchAll<PublicResult>((from, to) =>
    supabasePublic()
      .from('results')
      .select(
        'id, competitor_name, gender, age_class, is_open_class, run1, run2, total_seconds, total_display, ' +
          'class_rank, race_points, class_points, open_rank, open_race_points, open_class_points'
      )
      .eq('race_id', raceId)
      .eq('status', publication)
      .order('id')
      .range(from, to)
  )
}

export async function getStandings(
  seasonId: string,
  raceIds: string[]
): Promise<{ standings: PublicStanding[]; entries: PublicEntry[] }> {
  const db = supabasePublic()
  const standings = await fetchAll<PublicStanding>((from, to) =>
    db
      .from('standings')
      .select(
        'id, competitor_name, age_class, gender, is_open_class, total_points, starts, finishes, ' +
          'class_rank, elected_open_mid_season, provisional'
      )
      .eq('season_id', seasonId)
      .order('id')
      .range(from, to)
  )
  const entries = raceIds.length
    ? await fetchAll<PublicEntry>((from, to) =>
        db
          .from('standing_entries')
          .select('id, standing_id, race_id, class_points, open_class_points, result, counted, publication')
          .in('race_id', raceIds)
          .order('id')
          .range(from, to)
      )
    : []
  return { standings, entries }
}
