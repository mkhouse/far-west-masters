'use server'

/**
 * Previewing and importing a race's preliminary results.
 *
 * Preview writes nothing. Import fetches again and refuses if live-timing has
 * changed since the preview, so what lands in `results` is what the officer
 * looked at — see previewFingerprint in lib/results-import.ts.
 */

import { revalidatePath } from 'next/cache'
import { requireAppUser } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { recalculateAfterImport } from '@/lib/standings'
import { parseLiveTiming } from '@fwm/results-engine/parseLiveTiming'
import {
  PRELIMINARY_PARSER_VERSION,
  scorePreliminary,
} from '@fwm/results-engine/scorePreliminary'
import {
  fetchLiveTimingRace,
  importBlockers,
  matchPeople,
  previewFingerprint,
  summarise,
  toDatabaseRows,
  type ImportSummary,
} from '@/lib/results-import'

export interface PreviewRow {
  name: string
  ageClass: string
  isOpenClass: boolean
  matched: boolean
  run1: string | null
  run2: string | null
  total: string | null
  status: string | null
  classRank: number | null
  racePoints: number | null
  classPoints: number | null
  openRank: number | null
  openRacePoints: number | null
  openClassPoints: number | null
}

export interface ResultsActionState {
  ok: boolean
  error?: string
  /** Set by a preview: what Import must find unchanged. */
  hash?: string
  liveTimingName?: string | null
  blockers?: string[]
  summary?: ImportSummary
  rows?: PreviewRow[]
  /** Set by a completed import. */
  imported?: number
  /** What happened to the season standings after the import. */
  standings?: string
}

/** Fetch, parse, score and match — everything short of writing. */
async function prepare(raceId: string) {
  const db = supabaseAdmin()

  const { data: race } = await db
    .from('races')
    .select('id, status, run_count, factor, live_timing_id, season_id')
    .eq('id', raceId)
    .maybeSingle()
  if (!race) throw new Error('No such race.')
  if (race.live_timing_id === null) {
    throw new Error('This race has no live-timing id yet. Set it on Live-timing ids.')
  }

  const { data: season } = await db
    .from('seasons')
    .select('rules_verified, points_scale')
    .eq('id', race.season_id)
    .maybeSingle()

  const raw = await fetchLiveTimingRace(race.live_timing_id)
  const parsed = parseLiveTiming(raw)
  const scale = Array.isArray(season?.points_scale) ? (season.points_scale as number[]) : []
  const scored = scorePreliminary(parsed, race.factor, scale)

  const numbers = scored.rows.map((r) => r.usssa).filter((n): n is number => n !== null)
  const { data: people } = numbers.length
    ? await db.from('people').select('id, usssa').in('usssa', numbers)
    : { data: [] }

  const rows = matchPeople(scored.rows, (people ?? []) as Array<{ id: string; usssa: number }>)
  const blockers = importBlockers({ race, season: season ?? null, parsed, problems: scored.problems })

  return { raw, parsed, rows, blockers }
}

export async function previewResults(
  _prev: ResultsActionState | null,
  formData: FormData
): Promise<ResultsActionState> {
  await requireAppUser()
  const raceId = String(formData.get('race_id') ?? '')
  if (!raceId) return { ok: false, error: 'No race.' }

  try {
    const { parsed, rows, blockers } = await prepare(raceId)
    return {
      ok: true,
      hash: previewFingerprint(toDatabaseRows(rows)),
      liveTimingName: parsed.name,
      blockers,
      summary: summarise(rows),
      rows: rows.map((r) => ({
        name: r.competitorName,
        ageClass: r.ageClass,
        isOpenClass: r.isOpenClass,
        matched: r.personId !== null,
        run1: r.run1,
        run2: r.run2,
        total: r.totalDisplay,
        status: r.status,
        classRank: r.classRank,
        racePoints: r.racePoints,
        classPoints: r.classPoints,
        openRank: r.openRank,
        openRacePoints: r.openRacePoints,
        openClassPoints: r.openClassPoints,
      })),
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export async function importResults(
  _prev: ResultsActionState | null,
  formData: FormData
): Promise<ResultsActionState> {
  const user = await requireAppUser()
  const raceId = String(formData.get('race_id') ?? '')
  const previewed = String(formData.get('hash') ?? '')
  if (!raceId || !previewed) return { ok: false, error: 'Preview the race first.' }

  try {
    const { raw, parsed, rows, blockers } = await prepare(raceId)

    if (previewFingerprint(toDatabaseRows(rows)) !== previewed) {
      return {
        ok: false,
        error:
          'Live-timing has changed since you previewed it. Nothing was imported — preview again to see what it has now.',
      }
    }
    if (blockers.length) {
      return { ok: false, error: 'Nothing was imported.', blockers }
    }

    const { data, error } = await supabaseAdmin().rpc('import_preliminary_results', {
      p_race_id: raceId,
      p_raw_payload: raw,
      p_parsed: parsed,
      p_parser_version: PRELIMINARY_PARSER_VERSION,
      p_imported_by: user.userId,
      p_rows: toDatabaseRows(rows),
    })
    if (error) return { ok: false, error: `Nothing was imported: ${error.message}` }

    const standings = await recalculateAfterImport(raceId)
    revalidatePath('/admin/results')
    revalidatePath('/admin/standings')
    return { ok: true, imported: (data as { rows: number } | null)?.rows ?? rows.length, standings }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}
