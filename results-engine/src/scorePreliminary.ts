/**
 * Scoring a live-timing race into the rows `results` stores.
 *
 * The parser (parseLiveTiming.ts) decides who finished and in what time; the
 * engine (scoring.ts) decides rank and points. This joins them, and is the one
 * place that knows how an Open Class racer is written down.
 *
 * OPEN CLASS RACERS GET TWO RESULTS. Decided 2026-11-28:
 *
 *   - `open_*`  — their result against the other Open racers of their gender.
 *                 This is the one that counts.
 *   - `class_*` — what they would have scored in their own age class. Kept in
 *                 case it is needed later; it never counts.
 *
 * The age-class result is computed as if that racer ALONE had raced in their
 * class. It must not move anybody else: Open racers elect out of their age
 * class entirely, and the published results never show them displacing an
 * age-class racer. So two Open racers in the same class can both show rank 1,
 * and an Open racer faster than the class winner shows 0.00 while the real
 * winner also keeps 1st and 0.00.
 *
 * Everyone else gets `class_*` and leaves `open_*` empty.
 */

import { calculateScoring } from './scoring'
import type { PrelimRace, RunStatus } from './parseLiveTiming'
import type { Gender, RaceResult } from './types'

/** Bumped whenever this file or the parser changes what a row holds. */
export const PRELIMINARY_PARSER_VERSION = 'live-timing/1'

/** One row for `results`, before a person is matched to it. */
export interface PreliminaryRow {
  competitorName: string
  bib: number | null
  /** Digits only — live-timing prefixes a letter, `people.usssa` does not. */
  usssa: number | null
  gender: Gender
  /** Their real age class, Open racers included: 'M1', 'F7'. */
  ageClass: string
  isOpenClass: boolean
  run1: string | null
  run2: string | null
  totalSeconds: number | null
  totalDisplay: string | null
  status: RunStatus | null
  didNotStart: boolean

  classRank: number | null
  racePoints: number | null
  classPoints: number | null
  openRank: number | null
  openRacePoints: number | null
  openClassPoints: number | null
}

export interface ScoredPreliminary {
  rows: PreliminaryRow[]
  /**
   * Racers that cannot be written as they are — no recognisable age class, or
   * a name used twice. Any problem blocks the import: `results` needs a gender
   * and one row per name, and guessing either is how a wrong result looks
   * right.
   */
  problems: string[]
}

/**
 * The gender and canonical class from live-timing's `s` field.
 *
 * Live-timing writes women as `F` or, at some events, `W`; `results` stores
 * `F`. Returns null for anything that is not a letter and a class number.
 *
 * `MOP` / `FOP` is an Open racer whose age class live-timing never recorded —
 * 246 racers across the cached payloads, 31 of them WITHOUT `t=OP`, so the
 * class field alone has to be enough to call them Open. There is no age class
 * to score them in, so `openOnly` tells the caller to leave `class_*` empty.
 */
export function parseAgeClass(
  raw: string
): { gender: Gender; ageClass: string; openOnly: boolean } | null {
  const m = raw.trim().toUpperCase().match(/^([MFW])(\d{1,2}|OP)$/)
  if (!m) return null
  const gender: Gender = m[1] === 'M' ? 'M' : 'F'
  if (m[2] === 'OP') return { gender, ageClass: `${gender}OP`, openOnly: true }
  return { gender, ageClass: `${gender}${Number(m[2])}`, openOnly: false }
}

/**
 * The name as `results` stores it: "Lastname, Firstname".
 *
 * TRAP 6 again — live-timing writes "Hlubucek , Mark". Stored as written, the
 * same person gets a second spelling in the published results.
 */
export function cleanName(name: string): string {
  return name.replace(/\s+/g, ' ').replace(/\s+,/g, ',').trim()
}

/** `F1900005` → 1900005. Null when there are no digits to keep. */
export function usssaDigits(raw: string | null): number | null {
  if (!raw) return null
  const m = raw.trim().match(/^[A-Z]?(\d+)$/i)
  return m ? Number(m[1]) : null
}

/**
 * Score a parsed live-timing race.
 *
 * @param factor       The race's discipline factor (`races.factor`)
 * @param pointsScale  The season's class points (`seasons.points_scale`)
 */
export function scorePreliminary(
  race: PrelimRace,
  factor: number,
  pointsScale: number[]
): ScoredPreliminary {
  const problems: string[] = []
  const entrants: Entrant[] = []
  const seen = new Set<string>()

  for (const racer of race.racers) {
    const cls = parseAgeClass(racer.ageClass)
    if (!cls) {
      problems.push(
        `${racer.name} (bib ${racer.bib}) has no age class live-timing gives as one: "${racer.ageClass}".`
      )
      continue
    }
    if (seen.has(racer.normalizedName)) {
      problems.push(`${racer.name} appears twice.`)
      continue
    }
    seen.add(racer.normalizedName)
    entrants.push({
      competitorName: cleanName(racer.name),
      bib: /^\d+$/.test(racer.bib) ? Number(racer.bib) : null,
      usssa: usssaDigits(racer.usssa),
      gender: cls.gender,
      ageClass: cls.ageClass,
      isOpenClass: racer.isOpenClass || cls.openOnly,
      openOnly: cls.openOnly,
      run1: racer.run1 || null,
      run2: racer.run2 || null,
      totalSeconds: racer.totalSeconds,
      totalDisplay: racer.total,
      status: racer.status,
      didNotStart: racer.didNotStart,
    })
  }

  return { rows: scoreEntrants(entrants, factor, pointsScale), problems }
}

/** A racer ready to score: everything a row holds except the scoring. */
export type Entrant = Omit<
  PreliminaryRow,
  'classRank' | 'racePoints' | 'classPoints' | 'openRank' | 'openRacePoints' | 'openClassPoints'
> & {
  /** Open with no age class on record (`MOP`): `class_*` stays empty. */
  openOnly: boolean
}

/**
 * Score entrants into rows — the one place the Open Class rule lives, shared
 * by the preliminary and official imports so they cannot store Open racers
 * two different ways. See the comment at the top of this file.
 */
export function scoreEntrants(
  entrants: Entrant[],
  factor: number,
  pointsScale: number[]
): PreliminaryRow[] {
  const asResult = (e: Entrant, isOpenClass: boolean): RaceResult => ({
    publishedPosition: null,
    name: e.competitorName,
    gender: e.gender,
    ageClass: e.ageClass,
    classLabel: e.ageClass,
    isOpenClass,
    run1: e.run1,
    run2: e.run2,
    result: e.totalDisplay ?? e.status ?? 'DNS',
    totalSeconds: e.totalSeconds,
    publishedRacePoints: null,
  })

  // The race as it counts: Open racers scored against each other, everyone
  // else in their age class.
  const counted = calculateScoring(
    entrants.map((e) => asResult(e, e.isOpenClass)),
    factor,
    pointsScale
  )

  // The age-class field without any Open racer in it, for the hypothetical.
  const ageClassField = (ageClass: string) =>
    entrants
      .filter((e) => !e.isOpenClass && e.ageClass === ageClass)
      .map((e) => asResult(e, false))

  return entrants.map((e, i): PreliminaryRow => {
    const s = counted[i]!
    let classRank = s.classRank
    let racePoints = s.racePoints
    let classPoints = s.classPoints
    let openRank: number | null = null
    let openRacePoints: number | null = null
    let openClassPoints: number | null = null

    if (e.isOpenClass) {
      openRank = s.classRank
      openRacePoints = s.racePoints
      openClassPoints = s.classPoints
      if (e.openOnly) {
        // No age class on record, so nothing to score them against.
        classRank = racePoints = classPoints = null
      } else {
        // Scored alone among their age class, so nobody else moves.
        const field = [...ageClassField(e.ageClass), asResult(e, false)]
        const alone = calculateScoring(field, factor, pointsScale).at(-1)!
        classRank = alone.classRank
        racePoints = alone.racePoints
        classPoints = alone.classPoints
      }
    }

    const { openOnly: _openOnly, ...row } = e
    return { ...row, classRank, racePoints, classPoints, openRank, openRacePoints, openClassPoints }
  })
}
