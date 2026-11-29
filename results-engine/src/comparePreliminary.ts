/**
 * Preliminary against official: what changed for each racer.
 *
 * Promoted from bin/prelim-parity.ts, which still uses it, so the comparison
 * an officer reviews before publishing is the same code that measured 3808
 * identical racers across 74 historical races. A change here moves that
 * report; reports/preliminary-vs-official.md is the regression check.
 *
 * Every racer gets exactly one outcome, so the totals always reconcile and
 * nobody is quietly dropped.
 */

import { normalizeName, type PrelimRace } from './parseLiveTiming'
import { timeToSeconds } from './time'
import type { RaceResult } from './types'

/** Mutually exclusive outcomes, so per-race totals always reconcile. */
export type Outcome =
  | 'identical' // same class, same times
  | 'dns_dropped' // did not start; absent from official, as expected
  | 'removed' // in preliminary, gone from official, and NOT a DNS
  | 'added' // in official but not preliminary
  | 'class_changed' // age class or Open-class assignment differs
  | 'time_changed' // total time differs
  | 'status_changed' // finished vs did-not-finish differs

export const emptyCounts = (): Record<Outcome, number> => ({
  identical: 0,
  dns_dropped: 0,
  removed: 0,
  added: 0,
  class_changed: 0,
  time_changed: 0,
  status_changed: 0,
})

export interface Difference {
  outcome: Exclude<Outcome, 'identical'>
  name: string
  /** One line, as the parity report prints it. */
  detail: string
}

export interface Comparison {
  counts: Record<Outcome, number>
  differences: Difference[]
  /**
   * Live-timing never had run 2 while the official file does. Compared racer
   * by racer, every finisher would show as a large time change — meaningless,
   * because the preliminary data was not the same race yet. No per-racer
   * comparison is made.
   */
  incomplete: boolean
}

/** 'M8' and 'M08' are the same class written two ways. */
export function normalizeClass(c: string): string {
  const m = c.match(/^([MWF])(\d+)$/i)
  if (m) {
    const g = m[1]!.toUpperCase() === 'W' ? 'F' : m[1]!.toUpperCase()
    return `${g}${parseInt(m[2]!, 10)}`
  }
  return c.toUpperCase().replace(/^W/, 'F')
}

export function comparePreliminary(prelimRace: PrelimRace, official: RaceResult[]): Comparison {
  const { racers: prelim, twoRuns } = prelimRace
  const counts = emptyCounts()
  const differences: Difference[] = []
  const diff = (outcome: Difference['outcome'], name: string, detail: string) => {
    counts[outcome]++
    differences.push({ outcome, name, detail })
  }

  const officialTwoRuns = official.some((r) => r.run2 && r.run2.trim() !== '')
  if (officialTwoRuns && !twoRuns) {
    return { counts, differences, incomplete: true }
  }

  const prelimByName = new Map(prelim.map((r) => [normalizeName(r.name), r]))
  const officialByName = new Map(official.map((r) => [normalizeName(r.name), r]))

  // Walk the preliminary roster first: everyone who was expected to race.
  for (const [key, p] of prelimByName) {
    const o = officialByName.get(key)

    if (!o) {
      if (p.didNotStart) counts.dns_dropped++
      else diff('removed', p.name, `removed: ${p.name} [${p.ageClass}] present in preliminary, absent from official`)
      continue
    }

    // Compare the class each side actually scored the racer in. A difference
    // is a genuine reclassification — typically an Open election made after
    // the start list closed, which live-timing cannot know about.
    const prelimClass = p.isOpenClass
      ? `${p.ageClass.startsWith('F') || p.ageClass.startsWith('W') ? 'F' : 'M'}OP`
      : p.ageClass
    const officialClass = o.isOpenClass ? `${o.gender}OP` : o.ageClass
    const classDiffers = normalizeClass(prelimClass) !== normalizeClass(officialClass)

    // Finishing is judged from the runs, never `tt`: live-timing puts a time in
    // `tt` even after a disqualification, which would bury an overturned or
    // newly applied DSQ as an ordinary time correction.
    const isStatus = (run: string) => !!run && /^(DNF|DNS|DSQ|DQ)/i.test(run)
    const prelimFinished = !isStatus(p.run1) && (!twoRuns || !isStatus(p.run2))
    const officialFinished = o.totalSeconds !== null

    if (prelimFinished !== officialFinished) {
      diff(
        'status_changed',
        p.name,
        `status: ${p.name} preliminary=${prelimFinished ? 'finished' : p.rawTotal || 'no time'} ` +
          `official=${officialFinished ? 'finished' : o.result}`
      )
      continue
    }

    if (classDiffers) {
      diff('class_changed', p.name, `class: ${p.name} preliminary=${prelimClass} official=${officialClass}`)
      continue
    }

    // Totals recomputed from the runs; `tt` is sometimes only run 1.
    const r1 = timeToSeconds(p.run1)
    const r2 = twoRuns ? timeToSeconds(p.run2) : null
    const pSecs = twoRuns ? (r1 !== null && r2 !== null ? r1 + r2 : null) : r1
    if (pSecs !== null && o.totalSeconds !== null && Math.abs(pSecs - o.totalSeconds) > 0.005) {
      diff(
        'time_changed',
        p.name,
        `time: ${p.name} preliminary=${pSecs.toFixed(2)} official=${o.totalSeconds.toFixed(2)} ` +
          `(runs ${p.run1}${twoRuns ? ' + ' + p.run2 : ''}; tt=${p.rawTotal || '-'})`
      )
      continue
    }

    counts.identical++
  }

  // Anyone in the official results who was not on the preliminary roster.
  for (const [key, o] of officialByName) {
    if (!prelimByName.has(key)) {
      diff('added', o.name, `added: ${o.name} [${o.ageClass}] in official, absent from preliminary`)
    }
  }

  return { counts, differences, incomplete: false }
}
