/**
 * Race results: preliminary and official.
 *
 * One race at a time: preview, then import. Nothing is written by a preview,
 * and an import that finds its source changed since the preview writes
 * nothing either — see actions.ts and official-actions.ts.
 *
 * Two imports per race: preliminary from live-timing on race day, and official
 * from ACE when its file is posted. The official preview compares the two.
 */

import Link from 'next/link'
import { requireAppUser } from '@/lib/auth'
import { fetchAll } from '@/lib/fetch-all'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { pacificDate } from '@/lib/race-weekends'
import { SavedSchedule } from '../saved-schedule'
import { ResultsImport } from './results-import'
import { OfficialImport } from './official-import'

export default async function ResultsPage() {
  await requireAppUser()
  const db = supabaseAdmin()

  const { data: season } = await db
    .from('seasons')
    .select('id, name')
    .eq('active', true)
    .maybeSingle()

  const { data: raceRows } = season
    ? await db
        .from('races')
        .select('id, name, date, status, live_timing_id')
        .eq('season_id', season.id)
        .neq('status', 'canceled')
        .order('date')
    : { data: [] }

  const races = (raceRows ?? []) as Array<{
    id: string
    name: string
    date: string
    status: string
    live_timing_id: number | null
  }>

  // How many rows of each kind each race already has, paged.
  const existing = races.length
    ? await fetchAll<{ race_id: string; status: 'preliminary' | 'official' }>((from, to) =>
        db
          .from('results')
          .select('race_id, status')
          .in(
            'race_id',
            races.map((r) => r.id)
          )
          .order('id')
          .range(from, to)
      )
    : []
  const counts = new Map<string, { preliminary: number; official: number }>()
  for (const r of existing) {
    const c = counts.get(r.race_id) ?? { preliminary: 0, official: 0 }
    c[r.status]++
    counts.set(r.race_id, c)
  }

  // A race is listed once it can have results: it has a live-timing id, or it
  // has happened. A race with no id can still take its official file.
  const today = pacificDate()
  const listed = races.filter((r) => r.live_timing_id !== null || r.date <= today)

  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <p className="text-sm">
        <Link href="/admin" className="text-neutral-600 underline">
          &larr; Admin
        </Link>
      </p>

      <h1 className="mt-4 text-xl font-semibold">
        Results{season ? ` · ${season.name}` : ''}
      </h1>
      <p className="mt-1 text-sm text-neutral-600">
        Preliminary results come from live-timing on race day; official results
        from ACE when its file is posted. Preview shows exactly what would be
        written. Nothing is saved until you import, and an import re-checks that
        the source has not changed since you looked.
      </p>

      {season && <SavedSchedule seasonId={season.id} seasonName={season.name} />}

      {listed.length === 0 ? (
        <p className="mt-6 text-sm text-neutral-600">
          No race has happened or has a live-timing id yet.{' '}
          <Link href="/admin/live-timing" className="text-fwm-navy underline">
            Live-timing ids
          </Link>
        </p>
      ) : (
        <ul className="mt-6 space-y-3">
          {listed.map((race) => (
            <li
              key={race.id}
              className="rounded-lg border border-neutral-200 bg-surface p-4 dark:border-neutral-800"
            >
              <p className="font-medium">
                {race.date} &middot; {race.name}
              </p>
              <p className="mt-0.5 text-sm text-neutral-600">
                {race.status}
                {race.live_timing_id !== null && <> &middot; live-timing {race.live_timing_id}</>}
                {counts.get(race.id)?.preliminary
                  ? ` · ${counts.get(race.id)!.preliminary} preliminary`
                  : ''}
                {counts.get(race.id)?.official ? ` · ${counts.get(race.id)!.official} official` : ''}
              </p>

              <h3 className="mt-3 text-sm font-medium">Preliminary</h3>
              {race.live_timing_id !== null ? (
                <ResultsImport raceId={race.id} official={race.status === 'official'} />
              ) : (
                <p className="mt-1 text-sm text-neutral-600">
                  No live-timing id, so no preliminary import.
                </p>
              )}

              <h3 className="mt-4 text-sm font-medium">Official</h3>
              <OfficialImport raceId={race.id} />
            </li>
          ))}
        </ul>
      )}

      {races.length > listed.length && (
        <p className="mt-6 text-sm text-neutral-600">
          {races.length - listed.length} races are still to come and have no
          live-timing id yet, so they are not listed.{' '}
          <Link href="/admin/live-timing" className="text-fwm-navy underline">
            Live-timing ids
          </Link>
        </p>
      )}
    </main>
  )
}
