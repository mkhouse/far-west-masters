/**
 * Season standings from stored rows, and the tie rule they depend on.
 *
 * `npm run season` is the end-to-end check against ACE's published standings;
 * these pin the rules it exercises so a regression names itself.
 */
import { describe, expect, it } from 'vitest'
import { calculateScoring } from './scoring'
import { compatibleNames, seasonStandings, type StandingsResult } from './seasonStandings'
import { WC_POINTS_SCALE, type RaceResult } from './types'

describe('ties in a race share the place and its points', () => {
  const r = (name: string, t: number | null): RaceResult => ({
    publishedPosition: null,
    name,
    gender: 'M',
    ageClass: 'MOP',
    classLabel: 'Men Open Class',
    isOpenClass: true,
    run1: null,
    run2: null,
    result: '',
    totalSeconds: t,
    publishedRacePoints: null,
  })

  it('gives both 2nd and 80, and makes the next racer 4th — Alpine SL 1 of 2, 2026', () => {
    const scored = calculateScoring(
      [r('Hejna', 76.95), r('Filimon', 81.17), r('Papazian', 81.17), r('Lada', 87.64)],
      730,
      WC_POINTS_SCALE
    )
    expect(scored.map((s) => [s.name, s.classRank, s.classPoints])).toEqual([
      ['Hejna', 1, 100],
      ['Filimon', 2, 80],
      ['Papazian', 2, 80],
      ['Lada', 4, 50],
    ])
  })
})

const RACES = [
  { raceId: 'r1', index: 0, publication: 'official' as const },
  { raceId: 'r2', index: 1, publication: 'official' as const },
  { raceId: 'r3', index: 2, publication: 'preliminary' as const },
]

const res = (over: Partial<StandingsResult> & Pick<StandingsResult, 'raceId' | 'competitorName'>): StandingsResult => ({
  personId: null,
  gender: 'M',
  ageClass: 'M10',
  isOpenClass: false,
  status: null,
  classRank: 1,
  classPoints: 100,
  openRank: null,
  openClassPoints: null,
  ...over,
})

describe('seasonStandings', () => {
  it('counts each race in the group the racer scored in — Tim Stewart, 2026', () => {
    const { rows } = seasonStandings(
      RACES,
      [
        // Open for the first race, then back to his age class.
        res({ raceId: 'r1', competitorName: 'Stewart, Tim', isOpenClass: true, classPoints: 50, openRank: 11, openClassPoints: 24 }),
        res({ raceId: 'r2', competitorName: 'Stewart, Tim', classPoints: 100 }),
        res({ raceId: 'r3', competitorName: 'Stewart, Tim', classPoints: 80, classRank: 2 }),
      ],
      13
    )
    const age = rows.find((r) => !r.isOpenClass)!
    const open = rows.find((r) => r.isOpenClass)!
    expect([age.totalPoints, age.starts, age.electedOpenMidSeason]).toEqual([180, 2, true])
    // His age-class result in the Open race (50) never counts.
    expect([open.totalPoints, open.starts, open.electedOpenMidSeason]).toEqual([24, 1, true])
  })

  it('takes only the best N', () => {
    const { rows } = seasonStandings(
      RACES,
      [
        res({ raceId: 'r1', competitorName: 'A, A', classPoints: 100 }),
        res({ raceId: 'r2', competitorName: 'A, A', classPoints: 45 }),
        res({ raceId: 'r3', competitorName: 'A, A', classPoints: 80 }),
      ],
      2
    )
    expect(rows[0]!.totalPoints).toBe(180)
    expect(rows[0]!.entries.map((e) => e.counted)).toEqual([true, false, true])
  })

  it('counts a start unless DNS, and a finish only without a status', () => {
    const { rows } = seasonStandings(
      RACES,
      [
        res({ raceId: 'r1', competitorName: 'A, A' }),
        res({ raceId: 'r2', competitorName: 'A, A', status: 'DNF', classPoints: null, classRank: null }),
        res({ raceId: 'r3', competitorName: 'A, A', status: 'DNS', classPoints: null, classRank: null }),
      ],
      13
    )
    expect([rows[0]!.starts, rows[0]!.finishes]).toEqual([2, 1])
  })

  it('ranks ties with (t), and the next racer below them', () => {
    const { rows } = seasonStandings(
      RACES.slice(0, 1),
      [
        res({ raceId: 'r1', competitorName: 'A, A', classPoints: 80 }),
        res({ raceId: 'r1', competitorName: 'B, B', classPoints: 80 }),
        res({ raceId: 'r1', competitorName: 'C, C', classPoints: 50 }),
      ],
      13
    )
    expect(rows.map((r) => r.classRank).sort()).toEqual(['1(t)', '1(t)', '3'])
  })

  it('marks a row provisional while any race in it is preliminary', () => {
    const { rows } = seasonStandings(
      RACES,
      [res({ raceId: 'r1', competitorName: 'A, A' }), res({ raceId: 'r3', competitorName: 'B, B' })],
      13
    )
    expect(rows.find((r) => r.competitorName === 'A, A')!.provisional).toBe(false)
    expect(rows.find((r) => r.competitorName === 'B, B')!.provisional).toBe(true)
  })

  it('ignores results from races that do not count', () => {
    const { rows } = seasonStandings(RACES, [res({ raceId: 'big-sky', competitorName: 'A, A' })], 13)
    expect(rows).toEqual([])
  })

  it('joins a racer by member record across spellings', () => {
    const { rows } = seasonStandings(
      RACES,
      [
        res({ raceId: 'r1', competitorName: 'Stewart, Tim', personId: 'p1' }),
        res({ raceId: 'r2', competitorName: 'Stewart, Timothy', personId: 'p1' }),
      ],
      13
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]!.totalPoints).toBe(200)
  })

  it('refuses two unmatched racers it cannot tell apart', () => {
    const { problems } = seasonStandings(
      RACES,
      [
        res({ raceId: 'r1', competitorName: 'Smith, Don', personId: 'p1' }),
        res({ raceId: 'r2', competitorName: 'Smith, Don', personId: 'p2' }),
      ],
      13
    )
    expect(problems.join(' ')).toMatch(/Two different racers called Smith, Don/)
  })
})

describe('compatibleNames', () => {
  it.each([
    ['Stewart, Tim', 'Stewart, Timothy'],
    ['Skeen, Jeff', 'Skeen, Jeffrey'],
    ['Laudenschlager, Paul', 'Laudenschlager, K Paul'],
    ['Slucky, Andy', 'Slucky, Andrew'],
    ['Brake, Jim', 'Brake, James'],
    ['Heller, Robert', 'Heller, Robert-philippe'],
    ['Fat, J.C.', 'Fat, J.c.'],
  ])('%s is %s written differently', (a, b) => {
    expect(compatibleNames(a, b)).toBe(true)
  })

  it.each([
    ['Stewart, Tim', 'Stuart, Tim'],
    ['Smith, Don', 'Smith, Dana'],
    ['Smith, D', 'Smith, Don'],
  ])('%s is not %s', (a, b) => {
    expect(compatibleNames(a, b)).toBe(false)
  })
})
