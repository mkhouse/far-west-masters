/**
 * Load a PAST season's official results: schedule, race files, standings.
 *
 *   cd web
 *   npx tsx --tsconfig scripts/tsconfig.json --env-file=.env.local scripts/load-season.mts          # dry run
 *   npx tsx --tsconfig scripts/tsconfig.json --env-file=.env.local scripts/load-season.mts --apply  # writes
 *
 * (scripts/tsconfig.json stubs `server-only`, which is what lets a script import the
 * app's server modules, so this runs the app's own code rather than a copy of it.)
 *
 * WRITES NOTHING unless --apply is given, and refuses to write unless the standings
 * it computes match every total, rank, start and finish ACE published. Safe to run
 * again: races are added only if missing, and an official import replaces its own rows.
 *
 * WHO IS WHO. ACE prints names only and spells one racer several ways in a season
 * ("Stewart, Tim" / "Stewart, Timothy"). There is no preliminary import to match
 * through here, so spellings are joined as ACE's own standings join them — same
 * gender, compatible names, exactly one other spelling that fits — and every join is
 * printed. A joined racer with no member record is stored under one spelling, or they
 * would appear as two people in the standings.
 */

import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseAceResults } from '@fwm/results-engine/parseAce'
import { normalizeName } from '@fwm/results-engine/parseLiveTiming'
import { parseStandings } from '@fwm/results-engine/parseStandings'
import { scoreOfficial } from '@fwm/results-engine/scoreOfficial'
import { compatibleNames, seasonStandings } from '@fwm/results-engine/seasonStandings'
import { fetchAll } from '@/lib/fetch-all'
import { byClassFilesFor, fetchClassic, matchOfficialPeople, officialBlockers, seasonResultsPath } from '@/lib/official-import'
import { toDatabaseRows } from '@/lib/results-import'
import { buildScheduleDiff } from '@/lib/schedule-import'
import { parseSchedule } from '@/lib/schedule-parse'
import { recalculateStandings, standingsInput, type ResultRecord } from '@/lib/standings'
import { supabaseAdmin } from '@/lib/supabase/admin'

const SEASON = '2025-2026'
const APPLY = process.argv.includes('--apply')
const fail = (msg: string): never => {
  console.error(`\nSTOPPED: ${msg}\nNothing further was written.`)
  process.exit(1)
}

const db = supabaseAdmin()
const { data: season, error: seasonError } = await db
  .from('seasons')
  .select('id, name, year, best_n, active, rules_verified, points_scale')
  .eq('name', SEASON)
  .maybeSingle()
if (seasonError || !season) fail(`no season called ${SEASON}: ${seasonError?.message ?? ''}`)
if (season!.active) fail(`${SEASON} is the active season; this loads past ones.`)

// --- the schedule ---
const dir = fileURLToPath(new URL(`../../archive/${SEASON}/schedule/`, import.meta.url))
const file = readdirSync(dir).find((f) => f.endsWith('.html'))!
const { races: parsedRaces, warnings } = parseSchedule(readFileSync(dir + file, 'utf8'), SEASON)
const planned = buildScheduleDiff(parsedRaces, [], { season: SEASON, warnings }).toAdd
const { data: existing, error: existingError } = await db
  .from('races').select('id, slug, counts_toward_standings').eq('season_id', season!.id)
if (existingError) fail(existingError.message)
const known = new Set(existing!.map((r) => r.slug))
const missing = planned.filter((r) => !known.has(r.slug))
console.log(`${SEASON}: ${planned.length} races on the schedule, ${missing.length} to add`)

// --- ACE's files, one per race that was run ---
const index = await fetchClassic(seasonResultsPath(season!.year))
if (!index) fail('the classic site has no results page for the season.')
const run = planned.filter((r) => r.status !== 'canceled')
const { data: people, error: peopleError } = await db
  .from('people').select('id, first_name, last_name, results_first_name')
if (peopleError) fail(peopleError.message)

const scored = []
for (const race of run) {
  const files = byClassFilesFor(index!, race.date).filter((p) => p.includes(`-${race.discipline}-`))
  const sameDay = run.filter((r) => r.date === race.date && r.discipline === race.discipline)
  // As many files as races, taken in order. Anything else is a person's decision.
  if (files.length !== sameDay.length) fail(`${race.name}: ${sameDay.length} races that day but ${files.length} ACE files.`)
  const path = files[sameDay.findIndex((r) => r.slug === race.slug)]!
  const raw = await fetchClassic(path)
  if (!raw) fail(`${path} is missing.`)
  const parsed = parseAceResults(raw!)
  const s = scoreOfficial(parsed, race.factor, season!.points_scale as number[])
  const blockers = officialBlockers({
    race: { status: race.status, run_count: race.runCount },
    season: season!,
    fileTwoRuns: parsed.results.some((r) => r.run2 && r.run2.trim() !== ''),
    rowCount: s.rows.length,
    problems: s.problems,
  })
  if (blockers.length) fail(`${race.name}: ${blockers.join(' ')}`)
  scored.push({ race, path, raw: raw!, parsed, rows: matchOfficialPeople(s.rows, [], people!) })
  console.log(`  ${race.slug.padEnd(42)} ${String(s.rows.length).padStart(3)} racers  ${path.split('/').pop()}`)
}

// --- join the spellings of one racer ---
const all = scored.flatMap((s) => s.rows)
const spellings = [...new Set(all.map((r) => `${r.gender}|${r.competitorName}`))]
const canonical = new Map<string, { name: string; personId: string | null }>()
for (const key of spellings) {
  const [gender, name] = key.split('|') as ['M' | 'F', string]
  const fits = spellings.filter((o) => o !== key && o.startsWith(`${gender}|`) && compatibleNames(name, o.slice(2)))
  if (fits.length !== 1) continue
  const capitals = (n: string) => n.replace(/[^A-Z]/g, '').length
  const pair = [name, fits[0]!.slice(2)].sort(
    (a, b) => a.length - b.length || capitals(b) - capitals(a) || a.localeCompare(b)
  )
  // Both in one race: two people, whatever the names look like.
  const together = scored.some((s) => pair.every((n) => s.rows.some((r) => r.gender === gender && r.competitorName === n)))
  if (together) {
    console.log(`  NOT joined, both raced together: ${pair.join(' / ')}`)
    continue
  }
  const ids = [...new Set(all.filter((r) => r.gender === gender && pair.includes(r.competitorName) && r.personId).map((r) => r.personId!))]
  if (ids.length > 1) fail(`${pair.join(' and ')} look like one racer but match two members.`)
  canonical.set(key, { name: pair[0]!, personId: ids[0] ?? null })
  if (name !== pair[0]) console.log(`  joined: ${name} → ${pair[0]}${ids[0] ? ' (one member record)' : ''}`)
}
for (const r of all) {
  const c = canonical.get(`${r.gender}|${r.competitorName}`)
  if (!c) continue
  r.personId = c.personId
  if (!c.personId) r.competitorName = c.name
}
console.log(`  ${new Set(all.filter((r) => r.personId).map((r) => r.personId)).size} racers matched to members; ` +
  `${new Set(all.filter((r) => !r.personId).map((r) => r.competitorName)).size} have no member record`)

// --- prove it against ACE's standings before writing anything ---
const records: ResultRecord[] = scored.flatMap((s) =>
  toDatabaseRows(s.rows).map((r) => ({ ...r, race_id: s.race.slug, status: 'official' as const }))
)
const input = standingsInput(run.filter((r) => r.countsTowardStandings).map((r) => ({ id: r.slug })), records)
const ours = seasonStandings(input.races, input.results, season!.best_n)
if (ours.problems.length) fail(ours.problems.join(' '))
const standingsHtml = await fetchClassic(`/reports/results/${season!.year}/SS-BestNFinishes-ByClass.html`)
if (!standingsHtml) fail('ACE’s standings page is missing, so there is nothing to check against.')
const published = parseStandings(standingsHtml!).rows
const group = (r: { isOpenClass: boolean; gender: string; ageClass: string }) =>
  r.isOpenClass ? `OPEN:${r.gender}` : r.ageClass.replace(/^([MF])0*(\d+)$/, '$1$2')
const left = new Set(ours.rows)
let matched = 0
for (const exact of [true, false]) {
  for (const pub of published.filter((p) => !(p as { done?: boolean }).done)) {
    const fits = [...left].filter(
      (o) => group(o) === group(pub) &&
        (exact ? normalizeName(o.competitorName) === normalizeName(pub.name) : compatibleNames(o.competitorName, pub.name))
    )
    if (fits.length !== 1) continue
    const o = fits[0]!
    ;(pub as { done?: boolean }).done = true
    left.delete(o)
    if (o.totalPoints !== pub.totalPoints || o.classRank !== pub.position || o.starts !== pub.starts || o.finishes !== pub.finishes) {
      fail(`${pub.name} [${pub.classLabel}]: ours ${o.totalPoints}/${o.classRank}/${o.starts}/${o.finishes}, ACE ${pub.totalPoints}/${pub.position}/${pub.starts}/${pub.finishes}`)
    }
    matched++
  }
}
if (matched !== published.length || left.size) fail(`${matched} of ${published.length} published rows matched, ${left.size} of ours left over: ${[...left].map((r) => r.competitorName).join('; ')}`)
console.log(`\nStandings: all ${matched} rows match ACE's published totals, ranks, starts and finishes.`)

if (!APPLY) {
  console.log(`\nDRY RUN — nothing written. Add --apply to write ${missing.length} races and ${records.length} results.`)
  process.exit(0)
}

// --- write ---
if (missing.length) {
  const { error } = await db.from('races').insert(
    missing.map((r) => ({
      season_id: season!.id, name: r.name, slug: r.slug, date: r.date, venue: r.venue,
      discipline: r.discipline, factor: r.factor, run_count: r.runCount, status: r.status,
      series: r.series, counts_toward_standings: r.countsTowardStandings, notes: r.notes,
    }))
  )
  if (error) fail(`could not add races: ${error.message}`)
}
const { data: written, error: writtenError } = await db.from('races').select('id, slug').eq('season_id', season!.id)
if (writtenError) fail(writtenError.message)
const idOf = new Map(written!.map((r) => [r.slug, r.id]))
for (const s of scored) {
  const { error } = await db.rpc('import_official_results', {
    p_race_id: idOf.get(s.race.slug), p_raw_payload: s.raw, p_parsed: { source: s.path, ...s.parsed },
    p_parser_version: 'ace-html/1', p_imported_by: null, p_comparison: null, p_rows: toDatabaseRows(s.rows),
  })
  if (error) fail(`${s.race.name}: ${error.message}`)
  console.log(`  imported ${s.race.slug}`)
}
const recalculated = await recalculateStandings(season!.id)
if (!recalculated.ok) fail(`results are in, but standings failed: ${recalculated.error} ${recalculated.problems?.join(' ') ?? ''}`)

// --- read it back ---
const stored = await fetchAll<{ id: string }>((from, to) =>
  db.from('results').select('id, race_id').in('race_id', [...idOf.values()]).eq('status', 'official').order('id').range(from, to)
)
console.log(`\nDONE. ${stored.length} of ${records.length} results stored; ${recalculated.standings} of ${published.length} standings rows.`)
if (stored.length !== records.length || recalculated.standings !== published.length) process.exitCode = 1
