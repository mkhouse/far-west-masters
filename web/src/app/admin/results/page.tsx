/**
 * Preliminary results, fetched from live-timing.
 *
 * One race at a time: preview, then import. Nothing is written by a preview,
 * and an import that finds live-timing changed since the preview writes
 * nothing either — see actions.ts.
 *
 * Official (ACE) results are a later slice; this page brings in what
 * live-timing has on race day.
 */

import Link from 'next/link'
import { requireAppUser } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { ResultsImport } from './results-import'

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

  // How many preliminary rows each race already has, in one query.
  const { data: existing } = races.length
    ? await db
        .from('results')
        .select('race_id')
        .eq('status', 'preliminary')
        .in(
          'race_id',
          races.map((r) => r.id)
        )
    : { data: [] }
  const counts = new Map<string, number>()
  for (const r of (existing ?? []) as Array<{ race_id: string }>) {
    counts.set(r.race_id, (counts.get(r.race_id) ?? 0) + 1)
  }

  const withId = races.filter((r) => r.live_timing_id !== null)

  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <p className="text-sm">
        <Link href="/admin" className="text-neutral-600 underline">
          &larr; Admin
        </Link>
      </p>

      <h1 className="mt-4 text-xl font-semibold">
        Preliminary results{season ? ` · ${season.name}` : ''}
      </h1>
      <p className="mt-1 text-sm text-neutral-600">
        Fetched from live-timing on race day. Preview shows exactly what would be
        written; nothing is saved until you import, and an import re-checks that
        live-timing has not changed since you looked.
      </p>

      {withId.length === 0 ? (
        <p className="mt-6 text-sm text-neutral-600">
          No race has a live-timing id yet.{' '}
          <Link href="/admin/live-timing" className="text-fwm-navy underline">
            Set them on Live-timing ids
          </Link>
          .
        </p>
      ) : (
        <ul className="mt-6 space-y-3">
          {withId.map((race) => (
            <li
              key={race.id}
              className="rounded-lg border border-neutral-200 bg-surface p-4 dark:border-neutral-800"
            >
              <p className="font-medium">
                {race.date} &middot; {race.name}
              </p>
              <p className="mt-0.5 text-sm text-neutral-600">
                Live-timing {race.live_timing_id} &middot; {race.status}
                {counts.get(race.id)
                  ? ` · ${counts.get(race.id)} preliminary results imported`
                  : ''}
              </p>
              <ResultsImport raceId={race.id} official={race.status === 'official'} />
            </li>
          ))}
        </ul>
      )}

      {races.length > withId.length && (
        <p className="mt-6 text-sm text-neutral-600">
          {races.length - withId.length} more races have no live-timing id yet and
          are not listed.{' '}
          <Link href="/admin/live-timing" className="text-fwm-navy underline">
            Live-timing ids
          </Link>
        </p>
      )}
    </main>
  )
}
