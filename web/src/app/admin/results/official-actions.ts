'use server'

/**
 * Finding, previewing and importing a race's official results from ACE.
 *
 * Like the preliminary import: the preview writes nothing, and the import
 * fetches the file again and refuses if what it would write has changed since
 * the preview.
 */

import { revalidatePath } from 'next/cache'
import { requireAppUser } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { recalculateAfterImport } from '@/lib/standings'
import { parseAceResults } from '@fwm/results-engine/parseAce'
import { comparePreliminary } from '@fwm/results-engine/comparePreliminary'
import { scoreOfficial } from '@fwm/results-engine/scoreOfficial'
import type { PrelimRace } from '@fwm/results-engine/parseLiveTiming'
import { previewFingerprint, toDatabaseRows } from '@/lib/results-import'
import {
  byClassFilesFor,
  fetchClassic,
  fileLabel,
  matchOfficialPeople,
  officialBlockers,
  officialPathProblem,
  seasonResultsPath,
  summariseComparison,
  type ComparisonSummary,
} from '@/lib/official-import'
import type { PreviewRow } from './actions'

/** Bumped whenever the ACE parser or scoreOfficial change what a row holds. */
const OFFICIAL_PARSER_VERSION = 'ace-html/1'

export interface FileChoice {
  path: string
  label: string
}

export interface FindFilesState {
  ok: boolean
  error?: string
  files?: FileChoice[]
}

export interface OfficialState {
  ok: boolean
  error?: string
  path?: string
  hash?: string
  blockers?: string[]
  comparison?: ComparisonSummary
  mismatches?: Array<{ name: string; published: number; computed: number | null }>
  unmatched?: string[]
  matchedByName?: string[]
  rows?: PreviewRow[]
  imported?: number
  /** What happened to the season standings after the import. */
  standings?: string
}

async function loadRace(raceId: string) {
  const db = supabaseAdmin()
  const { data: race } = await db
    .from('races')
    .select('id, date, status, run_count, factor, season_id')
    .eq('id', raceId)
    .maybeSingle()
  if (!race) throw new Error('No such race.')
  const { data: season } = await db
    .from('seasons')
    .select('year, rules_verified, points_scale')
    .eq('id', race.season_id)
    .maybeSingle()
  return { race, season }
}

/** The ByClass files the classic site lists for this race's date. */
export async function findOfficialFiles(
  _prev: FindFilesState | null,
  formData: FormData
): Promise<FindFilesState> {
  await requireAppUser()
  try {
    const { race, season } = await loadRace(String(formData.get('race_id') ?? ''))
    if (!season) return { ok: false, error: 'There is no season for this race.' }
    const index = await fetchClassic(seasonResultsPath(season.year))
    if (index === null) {
      return { ok: false, error: `classic.farwestmasters.org has no results page for ${season.year} yet.` }
    }
    const files = byClassFilesFor(index, race.date)
    if (!files.length) {
      return {
        ok: false,
        error: `ACE has not posted anything for ${race.date} yet. Results usually follow within a few days.`,
      }
    }
    return { ok: true, files: files.map((path) => ({ path, label: fileLabel(path) })) }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

async function prepare(raceId: string, path: string) {
  const { race, season } = await loadRace(raceId)
  const pathProblem = officialPathProblem(path, race.date)
  if (pathProblem) throw new Error(pathProblem)

  const raw = await fetchClassic(path)
  if (raw === null) throw new Error('That file is no longer on classic.farwestmasters.org.')

  const parsed = parseAceResults(raw)
  const scale = Array.isArray(season?.points_scale) ? (season.points_scale as number[]) : []
  const scored = scoreOfficial(parsed, race.factor, scale)

  const db = supabaseAdmin()
  const { data: prelimImport } = await db
    .from('race_imports')
    .select('parsed')
    .eq('race_id', raceId)
    .eq('kind', 'preliminary')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const comparison = prelimImport?.parsed
    ? comparePreliminary(prelimImport.parsed as PrelimRace, parsed.results)
    : null

  const [{ data: prelimRows }, { data: people }] = await Promise.all([
    db
      .from('results')
      .select('competitor_name, person_id, age_class, is_open_class')
      .eq('race_id', raceId)
      .eq('status', 'preliminary'),
    db.from('people').select('id, first_name, last_name, results_first_name'),
  ])
  const rows = matchOfficialPeople(scored.rows, prelimRows ?? [], people ?? [])

  const blockers = officialBlockers({
    race,
    season: season ?? null,
    fileTwoRuns: parsed.results.some((r) => r.run2 && r.run2.trim() !== ''),
    rowCount: scored.rows.length,
    problems: scored.problems,
  })

  return { raw, parsed, scored, comparison, rows, blockers }
}

export async function previewOfficial(
  _prev: OfficialState | null,
  formData: FormData
): Promise<OfficialState> {
  await requireAppUser()
  const raceId = String(formData.get('race_id') ?? '')
  const path = String(formData.get('path') ?? '')
  if (!raceId || !path) return { ok: false, error: 'Pick a file first.' }

  try {
    const { scored, comparison, rows, blockers } = await prepare(raceId, path)
    return {
      ok: true,
      path,
      hash: previewFingerprint(toDatabaseRows(rows)),
      blockers,
      comparison: summariseComparison(comparison),
      mismatches: scored.mismatches,
      unmatched: rows.filter((r) => r.personId === null).map((r) => r.competitorName),
      matchedByName: rows.filter((r) => r.matchedBy === 'name').map((r) => r.competitorName),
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

export async function importOfficial(
  _prev: OfficialState | null,
  formData: FormData
): Promise<OfficialState> {
  const user = await requireAppUser()
  const raceId = String(formData.get('race_id') ?? '')
  const path = String(formData.get('path') ?? '')
  const previewed = String(formData.get('hash') ?? '')
  if (!raceId || !path || !previewed) return { ok: false, error: 'Preview the file first.' }

  try {
    const { raw, parsed, comparison, rows, blockers } = await prepare(raceId, path)
    if (previewFingerprint(toDatabaseRows(rows)) !== previewed) {
      return {
        ok: false,
        error: 'The file has changed since you previewed it. Nothing was imported — preview again.',
      }
    }
    if (blockers.length) return { ok: false, error: 'Nothing was imported.', blockers }

    const { data, error } = await supabaseAdmin().rpc('import_official_results', {
      p_race_id: raceId,
      p_raw_payload: raw,
      p_parsed: { source: path, ...parsed },
      p_parser_version: OFFICIAL_PARSER_VERSION,
      p_imported_by: user.userId,
      p_comparison: comparison,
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
