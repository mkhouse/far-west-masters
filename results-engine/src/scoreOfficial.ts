/**
 * Scoring an ACE results file into the rows `results` stores.
 *
 * Same rows, same Open Class rule as the preliminary import — both go through
 * scoreEntrants() — so a race's preliminary and official rows can be compared
 * column for column.
 *
 * THE ENGINE SCORES; ACE CHECKS. Race points are computed from the times, as
 * everywhere else in this system, and every one is compared with the points
 * ACE printed. They agree for 99.8% of 14,988 historical checks and every
 * disagreement is exactly 0.01 (rounding, see migration/scoring-history.md).
 * A bigger gap means the factor, a class or a time is wrong here, and is a
 * reason not to import.
 */

import { cleanName, scoreEntrants, type Entrant, type PreliminaryRow } from './scorePreliminary'
import { isNonFinish, normalizeStatus } from './time'
import type { ParsedRace } from './types'
import type { RunStatus } from './parseLiveTiming'

/** The largest gap from ACE's printed points that is the known rounding. */
export const POINTS_TOLERANCE = 0.01

export interface PointsMismatch {
  name: string
  published: number
  computed: number | null
}

export interface ScoredOfficial {
  rows: PreliminaryRow[]
  /** Reasons the file cannot be written as it is. Any one blocks the import. */
  problems: string[]
  /** Racers whose computed points differ from ACE's by more than 0.01. */
  mismatches: PointsMismatch[]
}

/**
 * A modern ACE class ('M05', 'F12', or an Open suffix 'M01') as `results`
 * stores it: 'M5'. Null for the ten-year classes used through 2009 ('M80+'),
 * which this season cannot have.
 */
export function officialClass(c: string): string | null {
  const m = c.toUpperCase().match(/^([MF])(\d{1,2})$/)
  return m ? `${m[1]}${Number(m[2])}` : null
}

function statusOf(result: string): RunStatus | null {
  if (!isNonFinish(result)) return null
  const s = normalizeStatus(result)
  return s === 'DSQ' ? 'DSQ' : s === 'DNS' ? 'DNS' : 'DNF'
}

export function scoreOfficial(
  race: ParsedRace,
  factor: number,
  pointsScale: number[]
): ScoredOfficial {
  const problems: string[] = []

  for (const label of race.unparsedSections) {
    problems.push(`The file has a section this importer does not recognise: "${label}".`)
  }
  if (race.ageGroupScheme !== 'five_year') {
    problems.push('The file uses the ten-year age groups from before 2010. This season cannot.')
  }

  const entrants: Entrant[] = []
  const published = new Map<string, number | null>()
  const seen = new Set<string>()

  for (const r of race.results) {
    const name = cleanName(r.name)
    const key = name.toLowerCase()
    if (seen.has(key)) {
      problems.push(`${name} appears twice.`)
      continue
    }
    seen.add(key)

    let ageClass: string
    let openOnly = false
    if (r.isOpenClass) {
      // The age class is ACE's name suffix. Without one there is nothing to
      // score them against in their age class.
      const own = r.openAgeClass ? officialClass(r.openAgeClass) : null
      if (own) ageClass = own
      else {
        ageClass = `${r.gender}OP`
        openOnly = true
      }
    } else {
      const own = officialClass(r.ageClass)
      if (!own) {
        problems.push(`${name} is in a class this importer cannot read: "${r.classLabel}".`)
        continue
      }
      ageClass = own
    }

    published.set(name, r.publishedRacePoints)
    entrants.push({
      competitorName: name,
      bib: null, // ACE prints no bibs
      usssa: null, // nor USSA numbers — see the people matching in the app
      gender: r.gender,
      ageClass,
      isOpenClass: r.isOpenClass,
      openOnly,
      run1: r.run1,
      run2: r.run2,
      // ACE's total is the official one; it is not re-added from the runs.
      totalSeconds: r.totalSeconds,
      totalDisplay: r.totalSeconds === null ? null : r.result,
      status: statusOf(r.result),
      didNotStart: /^DNS/i.test(r.run1 ?? r.result),
    })
  }

  const rows = scoreEntrants(entrants, factor, pointsScale)

  const mismatches: PointsMismatch[] = []
  for (const row of rows) {
    const pub = published.get(row.competitorName) ?? null
    if (pub === null) continue
    const computed = row.isOpenClass ? row.openRacePoints : row.racePoints
    if (computed === null || Math.abs(computed - pub) > POINTS_TOLERANCE + 1e-9) {
      mismatches.push({ name: row.competitorName, published: pub, computed })
    }
  }
  if (mismatches.length) {
    problems.push(
      `${mismatches.length} racers' race points differ from what ACE printed by more than ${POINTS_TOLERANCE}. ` +
        'Check the race’s factor and discipline before importing.'
    )
  }

  return { rows, problems, mismatches }
}
