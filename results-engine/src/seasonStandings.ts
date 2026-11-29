/**
 * Season standings from stored race results.
 *
 * WHICH GROUP A RACE COUNTS IN. Each race's points go to the group the racer
 * scored in that race: their age class (`class_points`) or Open Class
 * (`open_class_points`). A racer who elected Open part-way through therefore
 * has two standings rows, each with its own best-N, starts and finishes, and
 * both marked — exactly as ACE published Tim Stewart in 2026: 740 in M10, 24 in
 * Open. An Open racer's age-class result (`class_*` on an Open row) is kept for
 * reference and never counts here.
 *
 * WHICH RESULTS. Official where ACE's file has been imported, otherwise the
 * preliminary results, marked provisional (decided 2026-11-28). The caller
 * picks one publication per race; this file does not.
 *
 * WHO IS WHO. A racer is their member record where one was matched, otherwise
 * their name. Two unmatched racers who share a name in the same group cannot
 * be told apart, and are a problem rather than a merge.
 */

import { normalizeName } from './parseLiveTiming'
import { rankWithBestN, type SeasonRacer } from './standings'
import type { Gender } from './types'

export type Publication = 'preliminary' | 'official'

export interface StandingsRace {
  raceId: string
  /** Schedule order — the column a race occupies in published standings. */
  index: number
  publication: Publication
}

/** The parts of a stored `results` row that standings read. */
export interface StandingsResult {
  raceId: string
  personId: string | null
  competitorName: string
  gender: Gender
  ageClass: string
  isOpenClass: boolean
  status: 'DNF' | 'DNS' | 'DSQ' | null
  classRank: number | null
  classPoints: number | null
  openRank: number | null
  openClassPoints: number | null
}

export interface StandingEntry {
  raceId: string
  publication: Publication
  /** Points in this row's group; null for a non-finish. */
  points: number | null
  rank: number | null
  /** 'DNF' | 'DNS' | 'DSQ', or null when they finished. */
  result: string | null
  /** Among the best-N that make up the total. */
  counted: boolean
}

export interface StandingRow {
  personId: string | null
  competitorName: string
  gender: Gender
  /** The racer's age class, for an Open row too ('M5'), or 'MOP' if unknown. */
  ageClass: string
  isOpenClass: boolean
  totalPoints: number
  starts: number
  finishes: number
  /** '1', '2', '3(t)' */
  classRank: string
  /** Has rows in both an age class and Open this season — the published '*'. */
  electedOpenMidSeason: boolean
  /** At least one race in it is still preliminary. */
  provisional: boolean
  entries: StandingEntry[]
}

export interface SeasonStandings {
  rows: StandingRow[]
  problems: string[]
}

/**
 * A start is any entry that is not DNS; a finish is a scored result with no D
 * status — the rule in the Airtable base, and what ACE's standings count.
 */
const started = (r: StandingsResult) => r.status !== 'DNS'
const finished = (r: StandingsResult) => r.status === null

export function seasonStandings(
  races: StandingsRace[],
  results: StandingsResult[],
  bestN: number
): SeasonStandings {
  const problems: string[] = []
  const raceById = new Map(races.map((r) => [r.raceId, r]))

  interface Group {
    identity: string
    scoringClass: string
    sample: StandingsResult
    results: StandingsResult[]
  }
  const groups = new Map<string, Group>()
  const groupsOfIdentity = new Map<string, Set<string>>()

  for (const r of results) {
    if (!raceById.has(r.raceId)) continue // not a counting race
    const identity = r.personId ? `person:${r.personId}` : `name:${normalizeName(r.competitorName)}`
    const scoringClass = r.isOpenClass ? `OPEN:${r.gender}` : `AGE:${r.ageClass}`
    const key = `${identity}|${scoringClass}`
    const g = groups.get(key) ?? { identity, scoringClass, sample: r, results: [] }
    g.results.push(r)
    groups.set(key, g)
    const kinds = groupsOfIdentity.get(identity) ?? new Set<string>()
    kinds.add(r.isOpenClass ? 'open' : 'age')
    groupsOfIdentity.set(identity, kinds)
  }

  // One row per name per group is all `standings` can hold.
  const names = new Map<string, string>()
  for (const g of groups.values()) {
    const k = `${normalizeName(g.sample.competitorName)}|${g.sample.isOpenClass}`
    const other = names.get(k)
    if (other && other !== g.identity) {
      problems.push(
        `Two different racers called ${g.sample.competitorName} are in ${g.sample.isOpenClass ? 'Open' : g.sample.ageClass}. ` +
          'Match them to their member records so they can be told apart.'
      )
    }
    names.set(k, g.identity)
  }

  const groupKeys = [...groups.keys()]
  const racers: SeasonRacer[] = groupKeys.map((key) => {
    const g = groups.get(key)!
    return {
      name: key,
      scoringClass: g.scoringClass,
      entries: g.results.map((r) => ({
        raceIndex: raceById.get(r.raceId)!.index,
        points: r.isOpenClass ? r.openClassPoints : r.classPoints,
        started: started(r),
        finished: finished(r),
      })),
    }
  })

  const ranked = new Map(rankWithBestN(racers, bestN).map((s) => [s.name, s]))

  const rows = groupKeys.map((key): StandingRow => {
    const g = groups.get(key)!
    const s = ranked.get(key)!
    const counted = new Set(s.countedRaces)
    const entries = g.results
      .map((r): StandingEntry => {
        const race = raceById.get(r.raceId)!
        return {
          raceId: r.raceId,
          publication: race.publication,
          points: r.isOpenClass ? r.openClassPoints : r.classPoints,
          rank: r.isOpenClass ? r.openRank : r.classRank,
          result: r.status,
          counted: counted.has(race.index),
        }
      })
      .sort((a, b) => raceById.get(a.raceId)!.index - raceById.get(b.raceId)!.index)

    // The latest race's spelling and class: what the racer is now.
    const latest = [...g.results].sort(
      (a, b) => raceById.get(b.raceId)!.index - raceById.get(a.raceId)!.index
    )[0]!

    return {
      personId: latest.personId,
      competitorName: latest.competitorName,
      gender: latest.gender,
      ageClass: latest.ageClass,
      isOpenClass: latest.isOpenClass,
      totalPoints: s.totalPoints,
      starts: s.starts,
      finishes: s.finishes,
      classRank: s.classRank,
      electedOpenMidSeason: (groupsOfIdentity.get(g.identity)?.size ?? 0) > 1,
      provisional: entries.some((e) => e.publication === 'preliminary'),
      entries,
    }
  })

  return { rows, problems }
}

/**
 * Whether two "Last, First" names can be the same racer written two ways.
 *
 * ACE writes the same person differently from race to race — "Stewart, Tim"
 * and "Stewart, Timothy", "Skeen, Jeff" and "Skeen, Jeffrey", "Laudenschlager,
 * Paul" and "Laudenschlager, K Paul" all in 2025-2026 — and its published
 * standings treat each pair as one racer. Same last name, and one first name
 * starts or contains the other.
 *
 * NOT ENOUGH ON ITS OWN to say two names are one person — "Smith, Dan" and
 * "Smith, Daniel" may be two. Callers only use it where the field is already
 * narrowed to one candidate.
 */
/**
 * First names that are the same name and do not share a prefix. Only the ones
 * a prefix test misses: Tim/Timothy and Ken/Kenneth need no entry.
 */
const NICKNAMES: ReadonlyArray<readonly string[]> = [
  ['andy', 'andrew', 'drew'],
  ['dave', 'david'],
  ['jim', 'jimmy', 'james'],
  ['bob', 'bobby', 'robert', 'rob', 'robbie'],
  ['bill', 'billy', 'will', 'william', 'liam'],
  ['mike', 'mikey', 'michael', 'mick'],
  ['rick', 'ricky', 'dick', 'richard', 'rich'],
  ['tony', 'anthony'],
  ['ted', 'teddy', 'ed', 'eddie', 'edward'],
  ['jack', 'john', 'johnny', 'jon'],
  ['steve', 'stephen', 'steven'],
  ['larry', 'lawrence', 'laurence'],
  ['jerry', 'gerald', 'gerry'],
  ['chuck', 'charles', 'charlie'],
  ['hank', 'henry'],
  ['peggy', 'margaret', 'maggie', 'meg'],
  ['liz', 'beth', 'betsy', 'elizabeth', 'eliza'],
  ['kathy', 'cathy', 'kate', 'katie', 'katherine', 'catherine', 'kathryn'],
  ['peg', 'margaret'],
  ['sandy', 'sandra', 'alexandra'],
  ['patty', 'patricia', 'trish'],
  ['becky', 'rebecca'],
  ['nick', 'nicholas'],
  ['greg', 'gregory'],
  ['jeff', 'geoff', 'jeffrey', 'geoffrey'],
]

export function compatibleNames(a: string, b: string): boolean {
  const split = (n: string) => {
    const [last, first = ''] = normalizeName(n).split(',').map((s) => s.trim())
    return { last: last!, first: first.replace(/\./g, '') }
  }
  const x = split(a)
  const y = split(b)
  if (!x.last || x.last !== y.last || !x.first || !y.first) return false
  if (x.first === y.first) return true
  if (NICKNAMES.some((set) => set.includes(x.first) && set.includes(y.first))) return true
  const words = (s: string) => s.split(/[\s-]+/)
  const prefix = (p: string, q: string) => q.startsWith(p) && p.length >= 2
  return (
    prefix(x.first, y.first) ||
    prefix(y.first, x.first) ||
    words(y.first).includes(x.first) ||
    words(x.first).includes(y.first)
  )
}
