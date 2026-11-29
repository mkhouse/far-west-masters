/**
 * Importing a race's official results from ACE Scoring.
 *
 * ACE publishes each race to classic.farwestmasters.org as three files
 * (ByClass, ByGender, Overall) linked from the season's results page. The
 * ByClass file is the one imported — it is the one the parser and the parity
 * harness were built and verified on.
 *
 * Everything here except the fetch is pure, so the checks that protect the
 * published results are testable without a network or a database. Writing is
 * one database function, `import_official_results` (migration 0035).
 */

import { normalizeName } from '@fwm/results-engine/parseLiveTiming'
import { compatibleNames } from '@fwm/results-engine/seasonStandings'
import type { PreliminaryRow } from '@fwm/results-engine/scorePreliminary'
import type { Comparison } from '@fwm/results-engine/comparePreliminary'
import { hasPointsScale } from '@/lib/season-rules'

export const CLASSIC_HOST = 'https://classic.farwestmasters.org'

/** The season's results page, e.g. /raceinfo/2027/results. */
export function seasonResultsPath(seasonYear: number): string {
  return `/raceinfo/${seasonYear}/results`
}

/**
 * Fetch a page from the classic site, uncached.
 *
 * Only ever a PATH on that one host — the officer picks from links the site
 * itself lists, and the path is checked before this is called — so the server
 * can never be pointed at anywhere else. Decoded as Latin-1, as the parity
 * harness reads the same files; the site declares no charset.
 */
export async function fetchClassic(path: string): Promise<string | null> {
  if (!path.startsWith('/')) throw new Error('Not a path on the classic site.')
  const res = await fetch(CLASSIC_HOST + path, {
    headers: { 'User-Agent': 'FarWestMasters-admin/1.0 (official results import)' },
    cache: 'no-store',
  })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`classic.farwestmasters.org answered ${res.status} for ${path}.`)
  return new TextDecoder('iso-8859-1').decode(await res.arrayBuffer())
}

/** `2026-03-07` → `20260307`, the prefix ACE gives every file that day. */
const datePrefix = (isoDate: string) => isoDate.replaceAll('-', '')

const BY_CLASS = /^\/reports\/results\/\d{4}\/(\d{8})-[A-Za-z0-9-]+-ByClass\.html$/

/**
 * Whether a path is an ACE ByClass file for this race's date, or why not.
 *
 * A wrong file does not fail — it imports another race under this one's name —
 * so the date in the file name is checked against the race. It cannot tell
 * Mammoth's "1of4" from "2of4" on the same day; the officer does that.
 */
export function officialPathProblem(path: string, raceDate: string): string | null {
  const m = path.match(BY_CLASS)
  if (!m) return 'That is not an ACE results file (…-ByClass.html) on classic.farwestmasters.org.'
  if (m[1] !== datePrefix(raceDate)) {
    return `That file is for ${m[1]!.slice(0, 4)}-${m[1]!.slice(4, 6)}-${m[1]!.slice(6)}, not ${raceDate}.`
  }
  return null
}

/** Every ByClass file the season's results page links for this date. */
export function byClassFilesFor(indexHtml: string, raceDate: string): string[] {
  const out = new Set<string>()
  for (const m of indexHtml.matchAll(/href="([^"]+)"/g)) {
    const path = m[1]!
    if (officialPathProblem(path, raceDate) === null) out.add(path)
  }
  return [...out].sort()
}

/** `…/20260123-Mammoth-SG-1of4-ByClass.html` → `Mammoth SG 1of4`. */
export function fileLabel(path: string): string {
  const base = path.split('/').pop() ?? path
  return base.replace(/^\d{8}-/, '').replace(/-ByClass\.html$/, '').replaceAll('-', ' ')
}

export interface OfficialContext {
  race: { status: string; run_count: number }
  season: { rules_verified: boolean; points_scale: unknown } | null
  /** Whether ACE's file has second-run times. */
  fileTwoRuns: boolean
  rowCount: number
  /** From scoreOfficial. */
  problems: string[]
}

/** Every reason this file must not be imported for this race, or none. */
export function officialBlockers(ctx: OfficialContext): string[] {
  const out: string[] = []
  if (ctx.race.status === 'canceled') out.push('This race is canceled.')
  if (!ctx.season) out.push('There is no active season.')
  else if (!ctx.season.rules_verified || !hasPointsScale(ctx.season.points_scale)) {
    out.push('The season’s scoring rules are not set, so nothing can be scored. Set them on Season setup.')
  }
  if (ctx.rowCount === 0) out.push('The file has no racers in it.')
  else if (ctx.race.run_count === 2 && !ctx.fileTwoRuns) {
    out.push('The schedule says two runs and this file has one. It is probably a different race.')
  } else if (ctx.race.run_count === 1 && ctx.fileTwoRuns) {
    out.push('The schedule says one run and this file has two. It is probably a different race.')
  }
  out.push(...ctx.problems)
  return out
}

interface PersonName {
  id: string
  first_name: string
  last_name: string
  results_first_name: string | null
}

/** How the person was found, shown in the preview. */
export type MatchedBy = 'preliminary' | 'name' | null

/**
 * Attach a person to each official row.
 *
 * ACE carries names only, and a name match is how one person becomes two — or
 * two become one. So, in order:
 *
 *   1. The same race's preliminary row with the same name. That row was
 *      matched by USSA number, which is the strongest evidence there is.
 *   2. The same race's preliminary row in the same class whose name is the
 *      same written differently ("Stewart, Tim" / "Stewart, Timothy" — ACE
 *      does this from race to race), when exactly one such row exists.
 *   3. Exactly one person with that name (or their results-name variant).
 *      Two people with one name match neither.
 *
 * Anyone else is written with no person and listed; under-matching is the
 * safe direction (migration/schema-design.md, "Identity").
 */
export function matchOfficialPeople(
  rows: PreliminaryRow[],
  preliminary: Array<{
    competitor_name: string
    person_id: string | null
    age_class?: string
    is_open_class?: boolean
  }>,
  people: PersonName[]
): Array<PreliminaryRow & { personId: string | null; matchedBy: MatchedBy }> {
  const fromPrelim = new Map<string, string>()
  for (const p of preliminary) {
    if (p.person_id) fromPrelim.set(normalizeName(p.competitor_name), p.person_id)
  }

  const byName = new Map<string, Set<string>>()
  const add = (key: string, id: string) => {
    const set = byName.get(key) ?? new Set<string>()
    set.add(id)
    byName.set(key, set)
  }
  for (const p of people) {
    add(normalizeName(`${p.last_name}, ${p.first_name}`), p.id)
    if (p.results_first_name) add(normalizeName(`${p.last_name}, ${p.results_first_name}`), p.id)
  }

  return rows.map((r) => {
    const key = normalizeName(r.competitorName)
    const viaPrelim = fromPrelim.get(key)
    if (viaPrelim) return { ...r, personId: viaPrelim, matchedBy: 'preliminary' as const }
    const variants = preliminary.filter(
      (p) =>
        p.person_id &&
        p.age_class === r.ageClass &&
        p.is_open_class === r.isOpenClass &&
        compatibleNames(p.competitor_name, r.competitorName)
    )
    if (variants.length === 1) {
      return { ...r, personId: variants[0]!.person_id, matchedBy: 'preliminary' as const }
    }
    const named = byName.get(key)
    if (named && named.size === 1) {
      return { ...r, personId: [...named][0]!, matchedBy: 'name' as const }
    }
    return { ...r, personId: null, matchedBy: null }
  })
}

/** The comparison as the preview shows it: routine in a line, the rest listed. */
export interface ComparisonSummary {
  hadPreliminary: boolean
  incomplete: boolean
  identical: number
  nonStartersDropped: number
  /** Everything except identical and dropped non-starters, one line each. */
  needsALook: Array<{ outcome: string; detail: string }>
}

export function summariseComparison(c: Comparison | null): ComparisonSummary {
  if (!c) {
    return { hadPreliminary: false, incomplete: false, identical: 0, nonStartersDropped: 0, needsALook: [] }
  }
  return {
    hadPreliminary: true,
    incomplete: c.incomplete,
    identical: c.counts.identical,
    nonStartersDropped: c.counts.dns_dropped,
    needsALook: c.differences.map((d) => ({ outcome: d.outcome, detail: d.detail })),
  }
}
