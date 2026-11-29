#!/usr/bin/env tsx
/**
 * Preliminary vs official comparison
 * ----------------------------------
 * How often, and in what ways, do the preliminary results from live-timing differ
 * from the official results ACE Scoring publishes afterwards?
 *
 * This matters for a practical decision: how confidently can preliminary results
 * be published on race day? If the differences are almost all non-starters
 * disappearing, publishing quickly with a light disclaimer is safe and useful to
 * racers. If Open-class assignments routinely change, the disclaimer needs to say
 * so specifically.
 *
 * For each race we hold both sides:
 *   preliminary  live-timing's data endpoint, keyed by the ids recovered by
 *                migration/harvest-live-timing-ids.mjs
 *   official     the archived ACE results for the same race
 *
 * Every racer is classified into exactly one outcome, so the totals always
 * reconcile and nothing is quietly dropped.
 *
 * Usage:
 *   npm run prelim
 *   npm run prelim -- --season 2026
 *   npm run prelim -- --verbose
 *   npm run prelim -- --out ../reports/preliminary-vs-official.md
 */

import { readFile, writeFile, mkdir, access } from 'node:fs/promises'
import { join, resolve, dirname } from 'node:path'
import { parseAceResults } from '../src/parseAce'
import { parseLiveTiming } from '../src/parseLiveTiming'
import { comparePreliminary, emptyCounts, type Outcome } from '../src/comparePreliminary'

const ARCHIVE =
  process.env.FWM_ARCHIVE_DIR ||
  resolve(process.cwd(), '..', '..', 'fwm-results-archive')

const IDS_FILE = join(ARCHIVE, 'live-timing-ids.json')
const LT_CACHE = join(ARCHIVE, '_live-timing-races')
const UA = 'FWM-parity-research/1.0 (Far West Masters results migration)'
const DELAY = 1000

const argv = process.argv.slice(2)
const VERBOSE = argv.includes('--verbose')
const ONLY_SEASON = argv.includes('--season') ? argv[argv.indexOf('--season') + 1] : undefined
const OUT = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : undefined

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// ---------------------------------------------------------------------------
// live-timing race payload
// ---------------------------------------------------------------------------
//
// The parser lives in ../src/parseLiveTiming.ts, not here. It was written for
// this script and then promoted, so the importer and this comparison cannot
// drift apart: a trap fixed in one copy and not the other would make the
// parity report agree with code that no longer exists.



async function exists(p: string) {
  try {
    await access(p)
    return true
  } catch {
    return false
  }
}

/** Fetch a race payload, caching it so re-runs cost nothing. */
async function liveTimingRace(id: string): Promise<string> {
  await mkdir(LT_CACHE, { recursive: true })
  const dest = join(LT_CACHE, `race_${id}.txt`)
  if (await exists(dest)) return readFile(dest, 'latin1')

  const res = await fetch(`https://www.live-timing.com/includes/aj_race.php?r=${id}`, {
    headers: { 'User-Agent': UA },
  })
  await sleep(DELAY)
  if (!res.ok) return ''

  const text = new TextDecoder('iso-8859-1').decode(Buffer.from(await res.arrayBuffer()))
  await writeFile(dest, text, 'latin1')
  return text
}

// ---------------------------------------------------------------------------
// Comparison
// ---------------------------------------------------------------------------

interface RaceComparison {
  season: string
  file: string
  ltId: string
  prelimCount: number
  officialCount: number
  counts: Record<Outcome, number>
  details: string[]
  /** live-timing was missing run 2 entirely; not comparable racer-by-racer */
  incomplete?: boolean
}

const EMPTY_COUNTS = emptyCounts

async function compareRace(
  season: string,
  file: string,
  ltId: string
): Promise<RaceComparison | null> {
  const raw = await liveTimingRace(ltId)
  if (!raw) return null

  const parsed = parseLiveTiming(raw)
  const prelim = parsed.racers
  const officialHtml = await readFile(join(ARCHIVE, season, file), 'latin1')
  const { results: official } = parseAceResults(officialHtml)
  if (!prelim.length || !official.length) return null

  // The comparison itself lives in ../src/comparePreliminary.ts, so the
  // importer's review screen and this report cannot drift apart.
  const { counts, differences, incomplete } = comparePreliminary(parsed, official)
  return {
    season,
    file,
    ltId,
    prelimCount: prelim.length,
    officialCount: official.length,
    counts,
    details: differences.map((d) => d.detail),
    ...(incomplete ? { incomplete: true } : {}),
  }
}


// ---------------------------------------------------------------------------
async function main() {
  if (!(await exists(IDS_FILE))) {
    console.error(`No live-timing id map at ${IDS_FILE}`)
    console.error('Run: node migration/harvest-live-timing-ids.mjs')
    process.exit(1)
  }

  const ids: Record<string, { id: string; date: string; matchedBy?: string }> = JSON.parse(
    await readFile(IDS_FILE, 'utf8')
  )

  // By default compare only races whose live-timing id was matched reliably:
  // either it was the day's only candidate ('unique'), or it was paired on the
  // race number live-timing puts in the race name ('GS1', 'SL3').
  //
  // Excluded by default are ids paired purely by start order. Those can invert
  // when ACE's 1of2/2of2 numbering disagrees with live-timing's start times, and a
  // swapped pair reports every racer as changed — an artifact of the pairing, not
  // a real difference. Pass --include-ordered to measure those too.
  const includeOrdered = argv.includes('--include-ordered')
  const reliable = (m: string) => m === 'unique' || m.startsWith('race number')

  const entries = Object.entries(ids)
    .filter(([k]) => !ONLY_SEASON || k.startsWith(`${ONLY_SEASON}/`))
    .filter(([, v]) => includeOrdered || reliable(v.matchedBy ?? 'unique'))
    .sort()

  console.log('FWM preliminary (live-timing) vs official (ACE Scoring)')
  console.log(`archive: ${ARCHIVE}\n`)

  const comparisons: RaceComparison[] = []
  for (const [key, meta] of entries) {
    const [season, file] = key.split('/')
    const c = await compareRace(season!, file!, meta.id)
    if (c) comparisons.push(c)
  }

  if (!comparisons.length) {
    console.error('No races could be compared.')
    process.exit(1)
  }

  // ---- per-race table ----
  console.log('race                                              prelim  offic  same   DNS  chg')
  console.log('------------------------------------------------  ------  -----  ----  ----  ---')
  for (const c of comparisons.filter((c) => !c.incomplete)) {
    const changed =
      c.counts.removed + c.counts.added + c.counts.class_changed +
      c.counts.time_changed + c.counts.status_changed
    console.log(
      `${c.file.replace('-ByClass.html', '').slice(0, 48).padEnd(48)}  ` +
        `${String(c.prelimCount).padStart(6)}  ${String(c.officialCount).padStart(5)}  ` +
        `${String(c.counts.identical).padStart(4)}  ${String(c.counts.dns_dropped).padStart(4)}  ` +
        `${String(changed).padStart(3)}`
    )
  }

  // ---- totals ----
  const usable = comparisons.filter((c) => !c.incomplete)
  const incompleteRaces = comparisons.filter((c) => c.incomplete)
  const total = EMPTY_COUNTS()
  for (const c of usable) {
    for (const k of Object.keys(total) as Outcome[]) total[k] += c.counts[k]
  }
  const allRacers = Object.values(total).reduce((a, b) => a + b, 0)
  const changed =
    total.removed + total.added + total.class_changed + total.time_changed + total.status_changed

  const pct = (n: number) => `${((n / allRacers) * 100).toFixed(2)}%`

  console.log(`\nRaces compared: ${usable.length}` +
    (incompleteRaces.length ? `  (excluded ${incompleteRaces.length} where live-timing lacked run 2)` : ''))
  console.log(`Racer records : ${allRacers}\n`)
  console.log(`  identical                        ${String(total.identical).padStart(6)}  ${pct(total.identical)}`)
  console.log(`  did-not-start, dropped           ${String(total.dns_dropped).padStart(6)}  ${pct(total.dns_dropped)}   (expected)`)
  console.log(`  ------------------------------------------------`)
  console.log(`  class changed                    ${String(total.class_changed).padStart(6)}  ${pct(total.class_changed)}`)
  console.log(`  time changed                     ${String(total.time_changed).padStart(6)}  ${pct(total.time_changed)}`)
  console.log(`  status changed                   ${String(total.status_changed).padStart(6)}  ${pct(total.status_changed)}`)
  console.log(`  removed (not a DNS)              ${String(total.removed).padStart(6)}  ${pct(total.removed)}`)
  console.log(`  added in official                ${String(total.added).padStart(6)}  ${pct(total.added)}`)
  console.log(`  ------------------------------------------------`)
  console.log(`  MEANINGFUL CHANGES               ${String(changed).padStart(6)}  ${pct(changed)}`)

  if (VERBOSE) {
    console.log('\n--- details ---')
    for (const c of comparisons) {
      if (!c.details.length) continue
      console.log(`\n${c.season}/${c.file}  (live-timing ${c.ltId})`)
      for (const d of c.details.slice(0, 40)) console.log(`   ${d}`)
    }
  }

  if (OUT) {
    await mkdir(dirname(resolve(OUT)), { recursive: true })
    await writeFile(resolve(OUT), renderMarkdown(comparisons, total, allRacers, changed))
    console.log(`\nWrote ${resolve(OUT)}`)
  }
}

function renderMarkdown(
  comparisons: RaceComparison[],
  total: Record<Outcome, number>,
  allRacers: number,
  changed: number
): string {
  const pct = (n: number) => `${((n / allRacers) * 100).toFixed(2)}%`
  const usable = comparisons.filter((c) => !c.incomplete)
  const incomplete = comparisons.filter((c) => c.incomplete)

  const L: string[] = []
  L.push('# Preliminary vs official results', '')
  L.push('How the live-timing data available on race day compares with the official')
  L.push('results ACE Scoring publishes afterwards.', '')
  L.push('**The question this answers:** how confidently can preliminary results be')
  L.push('published at the venue, and what should the disclaimer actually say?', '')

  L.push('## Result', '')
  L.push(`Races compared: **${usable.length}** · racer records: **${allRacers}**`, '')
  L.push('| outcome | count | share |')
  L.push('|---|---:|---:|')
  L.push(`| identical | ${total.identical} | ${pct(total.identical)} |`)
  L.push(`| did-not-start, dropped (expected) | ${total.dns_dropped} | ${pct(total.dns_dropped)} |`)
  L.push(`| added in official | ${total.added} | ${pct(total.added)} |`)
  L.push(`| time changed | ${total.time_changed} | ${pct(total.time_changed)} |`)
  L.push(`| removed (not a DNS) | ${total.removed} | ${pct(total.removed)} |`)
  L.push(`| class changed | ${total.class_changed} | ${pct(total.class_changed)} |`)
  L.push(`| status changed (DQ) | ${total.status_changed} | ${pct(total.status_changed)} |`)
  L.push(`| **meaningful changes** | **${changed}** | **${pct(changed)}** |`)
  L.push('')

  L.push('## What it means', '')
  L.push('Most racers come through preliminary unchanged, and most of what does change')
  L.push('is **roster churn** — people added or removed — rather than corrections to')
  L.push('times or classes. Class and disqualification changes are both well under 1%.', '')
  L.push('So the race-day disclaimer should say **"who raced may still change"**, not')
  L.push('"these times may be wrong". The times are in good shape; the entry list is')
  L.push('what moves.', '')

  L.push('## Design consequences', '')
  L.push('1. **Refuse to publish an incomplete race.** If the official race has two runs')
  L.push('   and live-timing only has one, that is half a race — worse than publishing')
  L.push('   nothing. See the parsing traps in `live-timing-format.md`.')
  L.push('2. **Diff every official import against its preliminary** and have the')
  L.push('   processor review it. Roster changes are routine and can be summarised;')
  L.push('   a time correction or unexplained removal deserves attention.')
  L.push('3. **Allow a manual DQ override on preliminary results**, so accurate results')
  L.push('   can be announced while waiting for the timing file.', '')

  L.push('## Method and limits', '')
  L.push('Preliminary data comes from live-timing\'s race endpoint; official results come')
  L.push('from the archived ACE pages. Race ids were recovered automatically by')
  L.push('`migration/harvest-live-timing-ids.mjs`. Every racer is classified into exactly')
  L.push('one outcome, so the totals reconcile.', '')
  L.push('Limits worth stating:', '')
  L.push('- **Only reliably-matched races are counted.** Ids paired purely by start time')
  L.push('  are excluded by default, because a mis-ordered pair reports every racer as')
  L.push('  changed. Pass `--include-ordered` to see them.')
  if (incomplete.length) {
    L.push(`- **${incomplete.length} race(s) excluded** where live-timing never received run 2.`)
  }
  L.push('- **The time-changed figure is mixed.** It combines genuine corrections,')
  L.push('  sub-hundredth rounding differences, and live-timing data errors (one racer')
  L.push('  shows a 2.64-second slalom run). Treat it as an upper bound.')
  L.push('- Seasons before 2019 are not covered; live-timing coverage of FWM is thinner.', '')
  L.push('Regenerate with `npm run prelim -- --out ../reports/preliminary-vs-official.md`.')

  return L.join('\n') + '\n'
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
