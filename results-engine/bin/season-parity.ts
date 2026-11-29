#!/usr/bin/env tsx
/**
 * Season parity, end to end
 * -------------------------
 * From ACE's race files to season standings, through the same code the app
 * runs — parseAce → scoreOfficial → seasonStandings — compared with the
 * standings ACE published for the same season.
 *
 * standings-parity.ts checks the best-N arithmetic starting from the published
 * standings page. This checks everything before it as well: the race scoring,
 * the Open Class rule, starts and finishes, and which group each race's points
 * land in. A mismatch here is a real difference in what the app would publish.
 *
 * Usage:
 *   npm run season
 *   npm run season -- --season 2026 --verbose
 */

import { readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseAceResults } from '../src/parseAce'
import { scoreOfficial } from '../src/scoreOfficial'
import { normalizeClass } from '../src/comparePreliminary'
import { normalizeName } from '../src/parseLiveTiming'
import { parseStandings } from '../src/parseStandings'
import { compatibleNames, seasonStandings, type StandingsResult } from '../src/seasonStandings'
import { bestNForSeason } from '../src/standings'
import { factorsForSeason, pointsScaleForSeason, type Discipline } from '../src/types'

const ARCHIVE =
  process.env.FWM_ARCHIVE_DIR || resolve(process.cwd(), '..', '..', 'fwm-results-archive')
const argv = process.argv.slice(2)
const VERBOSE = argv.includes('--verbose')
const SEASONS = argv.includes('--season')
  ? [argv[argv.indexOf('--season') + 1]!]
  : ['2025', '2026']

async function main() {
  console.log('FWM season parity — race files → standings, vs published standings\n')
  console.log('season  races  racers   total        rank         starts       finishes     race cells')
  let failed = false

  for (const season of SEASONS) {
    const year = Number(season)
    const dir = join(ARCHIVE, season)
    const files = (await readdir(dir)).filter((f) => /^\d{8}-.*-ByClass\.html$/.test(f)).sort()
    const standingsFile = (await readdir(dir)).find((f) => /^SS-.*ByClass\.html$/.test(f))
    if (!standingsFile) continue

    const factors = factorsForSeason(year)
    const scale = pointsScaleForSeason(year)
    const races = files.map((f, index) => ({ raceId: f, index, publication: 'official' as const }))
    const results: StandingsResult[] = []
    for (const f of files) {
      const discipline = f.match(/-(SL|GS|SG|DH|AC)-/)![1] as Discipline
      const scored = scoreOfficial(parseAceResults(await readFile(join(dir, f), 'latin1')), factors[discipline], scale)
      for (const r of scored.rows) {
        results.push({
          raceId: f,
          personId: null,
          competitorName: r.competitorName,
          gender: r.gender,
          ageClass: r.ageClass,
          isOpenClass: r.isOpenClass,
          status: r.status,
          classRank: r.classRank,
          classPoints: r.classPoints,
          openRank: r.openRank,
          openClassPoints: r.openClassPoints,
        })
      }
    }

    // IDENTITY. The archive has no member records, so racers are joined the way
    // ACE's own standings join them: same gender and last name, compatible
    // first names, and only when exactly one other spelling fits. In the app
    // this is done by the member match instead; here it stands in for it, and
    // the joins it made are printed so none is silent.
    const spellings = [...new Set(results.map((r) => `${r.gender}|${r.competitorName}`))]
    const canonical = new Map<string, string>()
    const merged: string[] = []
    for (const s of spellings) {
      const [g, name] = s.split('|') as [string, string]
      const fits = spellings.filter((o) => o !== s && o.startsWith(`${g}|`) && compatibleNames(name, o.slice(2)))
      if (fits.length === 1) {
        const other = fits[0]!.slice(2)
        const pick = [name, other].sort((p, q) => p.length - q.length || p.localeCompare(q))[0]!
        canonical.set(name, pick)
        if (pick !== name) merged.push(`${name} → ${pick}`)
      }
    }
    for (const r of results) r.personId = canonical.has(r.competitorName) ? `same:${canonical.get(r.competitorName)}` : null

    const ours = seasonStandings(races, results, bestNForSeason(files.length, year))
    const key = (open: boolean, gender: string, ageClass: string, name: string) =>
      `${open ? `OPEN:${gender}` : `AGE:${normalizeClass(ageClass)}`}|${normalizeName(name)}`
    const byKey = new Map(ours.rows.map((r) => [key(r.isOpenClass, r.gender, r.ageClass, r.competitorName), r]))

    const published = parseStandings(await readFile(join(dir, standingsFile), 'latin1'))
    let t = 0, rk = 0, st = 0, fn = 0, cells = 0, cellsOk = 0, missing = 0
    const problems: string[] = [...ours.problems]

    // PAIRING. ACE's standings page prints the registered name ("Crowell, Sam")
    // where every race file says "Crowell, Samuel", so a row is paired with the
    // one compatible name in the same group when the exact name is not there.
    const group = (k: string) => k.slice(0, k.indexOf('|'))
    const pairs = new Map<(typeof published.rows)[number], string>()
    for (const pub of published.rows) {
      const k = key(pub.isOpenClass, pub.gender, pub.ageClass, pub.name)
      if (byKey.has(k)) pairs.set(pub, k)
    }
    for (const k of pairs.values()) byKey.delete(k)
    const exact = new Map(ours.rows.map((r) => [key(r.isOpenClass, r.gender, r.ageClass, r.competitorName), r]))
    for (const pub of published.rows) {
      if (pairs.has(pub)) continue
      const k = key(pub.isOpenClass, pub.gender, pub.ageClass, pub.name)
      const fits = [...byKey.keys()].filter((o) => group(o) === group(k) && compatibleNames(pub.name, byKey.get(o)!.competitorName))
      if (fits.length === 1) {
        pairs.set(pub, fits[0]!)
        byKey.delete(fits[0]!)
      }
    }

    for (const pub of published.rows) {
      const paired = pairs.get(pub)
      const o = paired ? exact.get(paired) : undefined
      if (!o) {
        missing++
        problems.push(`missing: ${pub.name} [${pub.classLabel}]`)
        continue
      }
      const check = (ok: boolean, what: string, a: unknown, b: unknown) => {
        if (!ok) problems.push(`${pub.name} [${pub.classLabel}] ${what}: ours=${a} published=${b}`)
        return ok ? 1 : 0
      }
      t += check(o.totalPoints === pub.totalPoints, 'total', o.totalPoints, pub.totalPoints)
      rk += check(o.classRank === pub.position, 'rank', o.classRank, pub.position)
      st += check(o.starts === pub.starts, 'starts', o.starts, pub.starts)
      fn += check(o.finishes === pub.finishes, 'finishes', o.finishes, pub.finishes)

      // Per-race points, by column: our races are in file order, which is
      // schedule order.
      for (const c of pub.cells) {
        if (c.points === null) continue
        cells++
        const e = o.entries.find((x) => x.raceId === files[c.raceIndex])
        if (e?.points === c.points) cellsOk++
        else problems.push(`${pub.name} [${pub.classLabel}] race ${c.raceIndex + 1}: ours=${e?.points ?? '-'} published=${c.points}`)
      }
    }
    for (const extra of byKey.values()) {
      problems.push(`extra: ${extra.competitorName} [${extra.isOpenClass ? 'Open' : extra.ageClass}] not in published standings`)
    }

    const n = published.rows.length
    const pc = (ok: number, all = n) => `${((ok / all) * 100).toFixed(1)}%`.padStart(6)
    console.log(
      `${season}   ${String(files.length).padStart(5)}  ${String(n).padStart(6)}   ` +
        `${pc(t)}       ${pc(rk)}       ${pc(st)}       ${pc(fn)}       ${pc(cellsOk, cells)} (${cellsOk}/${cells})` +
        (missing ? `   ${missing} missing` : '')
    )
    if (merged.length) console.log(`    joined ${merged.length} spellings: ${merged.join('; ')}`)
    if (problems.length) {
      failed = true
      for (const p of VERBOSE ? problems : problems.slice(0, 10)) console.log('    ' + p)
      if (!VERBOSE && problems.length > 10) console.log(`    ... and ${problems.length - 10} more (--verbose)`)
    }
  }

  if (failed) process.exitCode = 1
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
