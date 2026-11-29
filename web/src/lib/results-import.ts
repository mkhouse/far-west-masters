/**
 * Importing a race's preliminary results from live-timing.
 *
 * The parser and the scoring live in the results engine; this is what sits
 * between them and the database: the fetch, the reasons to refuse, and matching
 * racers to people. Everything except `fetchLiveTimingRace` is pure, so the
 * refusals — the part that protects the published results — are testable
 * without a network or a database.
 *
 * Writing happens in one database function, `import_preliminary_results`
 * (migration 0034), so an import lands whole or not at all.
 */

import { createHash } from 'node:crypto'
import { refusalReason, type PrelimRace } from '@fwm/results-engine/parseLiveTiming'
import type { PreliminaryRow } from '@fwm/results-engine/scorePreliminary'
import { hasPointsScale } from '@/lib/season-rules'

/** The data endpoint behind live-timing's results page. */
export function liveTimingRaceUrl(id: number): string {
  return `https://www.live-timing.com/includes/aj_race.php?r=${id}`
}

/**
 * Live-timing's bytes as text.
 *
 * Live-timing sends `Content-Type: text/html; charset=ISO-8859-1`, and
 * `Response.text()` ignores that and always decodes UTF-8 — so "Müller" would
 * be stored as "M\uFFFDller". No cached payload had an accented name as of
 * 2026-11-28, which is why it went unnoticed; the parity harness has always
 * decoded Latin-1.
 */
export function decodeLiveTiming(bytes: ArrayBuffer): string {
  return new TextDecoder('iso-8859-1').decode(bytes)
}

/**
 * Fetch a race's payload, uncached.
 *
 * Never cached: the point of fetching is to see what live-timing has now, and
 * the import compares this against what the preview showed. Sends only the
 * race id — no member data leaves this system.
 */
export async function fetchLiveTimingRace(id: number): Promise<string> {
  const res = await fetch(liveTimingRaceUrl(id), {
    headers: { 'User-Agent': 'FarWestMasters-admin/1.0 (results import)' },
    cache: 'no-store',
  })
  if (!res.ok) throw new Error(`Live-timing answered ${res.status} for race ${id}.`)
  return decodeLiveTiming(await res.arrayBuffer())
}

/**
 * A fingerprint of what an import would write, so the import can prove it is
 * writing what the preview showed. Live-timing changes between runs and after
 * protests; an officer who previewed run 1 must not import run 2 sight unseen.
 *
 * NOT a hash of the raw payload. Live-timing's first header field is a server
 * timestamp (`1=0=795897666.57631`) that changes on every request, so a raw
 * hash differs between any two fetches and would refuse every import. Checked
 * against race 306870 on 2026-11-28: two fetches three seconds apart differed
 * in that field and nowhere else.
 */
export function previewFingerprint(rows: unknown): string {
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0, 16)
}

export interface ImportContext {
  race: {
    status: string
    run_count: number
    live_timing_id: number | null
  }
  season: {
    rules_verified: boolean
    points_scale: unknown
  } | null
  parsed: PrelimRace
  /** From scorePreliminary — racers that cannot be written as they are. */
  problems: string[]
}

/**
 * Every reason this race must not be imported, or an empty list.
 *
 * All of them, not the first: an officer fixing one only to meet the next is
 * an afternoon lost.
 */
export function importBlockers(ctx: ImportContext): string[] {
  const out: string[] = []
  const { race, season, parsed } = ctx

  if (race.status === 'official') {
    out.push('This race already has official results. A preliminary import would change nothing.')
  }
  if (race.status === 'canceled') out.push('This race is canceled.')

  if (!season) {
    out.push('There is no active season.')
  } else if (!season.rules_verified || !hasPointsScale(season.points_scale)) {
    out.push('The season’s scoring rules are not set, so nothing can be scored. Set them on Season setup.')
  }

  // A wrong id does not fail: it imports somebody else's race. The payload
  // says which race it is, so check.
  if (parsed.id !== null && String(race.live_timing_id) !== parsed.id) {
    out.push(
      `Live-timing sent race ${parsed.id}, not ${race.live_timing_id}. Check the id on Live-timing ids.`
    )
  }

  const refusal = refusalReason(parsed, race.run_count === 2)
  if (refusal) out.push(refusal)

  out.push(...ctx.problems)
  return out
}

/**
 * Attach a person to each row by US Ski & Snowboard number.
 *
 * Never by name — live-timing writes "Hlubucek , Mark", and a name match is
 * how one person becomes two. A racer with no number, or one nobody has, is
 * still written and scored, with no person; the preview names them.
 */
export function matchPeople(
  rows: PreliminaryRow[],
  people: Array<{ id: string; usssa: number | string | null }>
): Array<PreliminaryRow & { personId: string | null }> {
  const byNumber = new Map<number, string>()
  for (const p of people) {
    if (p.usssa !== null && p.usssa !== '') byNumber.set(Number(p.usssa), p.id)
  }
  return rows.map((r) => ({
    ...r,
    personId: r.usssa === null ? null : (byNumber.get(r.usssa) ?? null),
  }))
}

/** The shape `import_preliminary_results` reads from `p_rows`. */
export function toDatabaseRows(rows: Array<PreliminaryRow & { personId: string | null }>) {
  return rows.map((r) => ({
    person_id: r.personId,
    competitor_name: r.competitorName,
    bib: r.bib,
    gender: r.gender,
    age_class: r.ageClass,
    is_open_class: r.isOpenClass,
    run1: r.run1,
    run2: r.run2,
    total_seconds: r.totalSeconds,
    total_display: r.totalDisplay ?? r.status,
    class_rank: r.classRank,
    race_points: r.racePoints,
    class_points: r.classPoints,
    open_rank: r.openRank,
    open_race_points: r.openRacePoints,
    open_class_points: r.openClassPoints,
  }))
}

export interface ImportSummary {
  racers: number
  finishers: number
  open: number
  didNotStart: number
  didNotFinish: number
  disqualified: number
  unmatched: string[]
}

export function summarise(rows: Array<PreliminaryRow & { personId: string | null }>): ImportSummary {
  return {
    racers: rows.length,
    finishers: rows.filter((r) => r.totalSeconds !== null).length,
    open: rows.filter((r) => r.isOpenClass).length,
    didNotStart: rows.filter((r) => r.status === 'DNS').length,
    didNotFinish: rows.filter((r) => r.status === 'DNF').length,
    disqualified: rows.filter((r) => r.status === 'DSQ').length,
    unmatched: rows.filter((r) => r.personId === null).map((r) => r.competitorName),
  }
}
