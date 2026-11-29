/**
 * How a live-timing race becomes `results` rows — above all, how an Open Class
 * racer is written down (decided 2026-11-28; see scorePreliminary.ts).
 *
 * Inline records follow the real payload format. The last block reads the
 * cached Bernard Cup payload when the archive is checked out beside this repo.
 */
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import { parseLiveTiming } from './parseLiveTiming'
import { cleanName, parseAgeClass, scorePreliminary, usssaDigits } from './scorePreliminary'
import { WC_POINTS_SCALE } from './types'

const GS = 1010
const HEADER = 'hN=TEST MASTERS GS|hT=Giant Slalom=Masters|hR=PALISADES TAHOE|hID=1'
const racer = (bib: number, name: string, cls: string, r1: string, r2: string, open = false) =>
  `|b=${bib}|m=${name}|${open ? 't=OP|' : ''}s=${cls}|un=F${1000000 + bib}|r1=${r1}=0|r2=${r2}=0`

const score = (...racers: string[]) =>
  scorePreliminary(parseLiveTiming(HEADER + racers.join('')), GS, WC_POINTS_SCALE)

const row = (rows: ReturnType<typeof score>['rows'], name: string) =>
  rows.find((r) => r.competitorName === name)!

describe('reading live-timing fields', () => {
  it('maps W to F and drops leading zeros', () => {
    expect(parseAgeClass('W05')).toEqual({ gender: 'F', ageClass: 'F5', openOnly: false })
    expect(parseAgeClass('m13')).toEqual({ gender: 'M', ageClass: 'M13', openOnly: false })
  })

  it('reads MOP as Open with no age class', () => {
    expect(parseAgeClass('MOP')).toEqual({ gender: 'M', ageClass: 'MOP', openOnly: true })
  })

  it('refuses a class it cannot read rather than guessing a gender', () => {
    expect(parseAgeClass('')).toBeNull()
    expect(parseAgeClass('M')).toBeNull()
  })

  it('keeps the digits of a USSA number — people.usssa has no letter', () => {
    expect(usssaDigits('F1900005')).toBe(1900005)
    expect(usssaDigits('X1900003')).toBe(1900003)
    expect(usssaDigits('1900005')).toBe(1900005)
    expect(usssaDigits(null)).toBeNull()
    expect(usssaDigits('n/a')).toBeNull()
  })

  it('stores "Hlubucek , Mark" as "Hlubucek, Mark"', () => {
    expect(cleanName('Hlubucek , Mark')).toBe('Hlubucek, Mark')
    expect(cleanName('  de  Miguel,  Tomas ')).toBe('de Miguel, Tomas')
  })
})

describe('age-class racers', () => {
  it('scores within the class and leaves open_* empty', () => {
    const { rows, problems } = score(
      racer(1, 'Fast, Al', 'M5', '50.00', '50.00'),
      racer(2, 'Slow, Bo', 'M5', '51.00', '51.00')
    )
    expect(problems).toEqual([])
    expect(row(rows, 'Fast, Al')).toMatchObject({ classRank: 1, racePoints: 0, classPoints: 100, openRank: null })
    expect(row(rows, 'Slow, Bo')).toMatchObject({ classRank: 2, racePoints: 20.2, classPoints: 80 })
  })
})

describe('Open Class racers get both results', () => {
  const field = [
    racer(1, 'Winner, Real', 'M5', '50.00', '50.00'),
    racer(2, 'Second, Real', 'M5', '51.00', '51.00'),
    racer(3, 'Quick, Open', 'M5', '49.00', '49.00', true),
    racer(4, 'Other, Open', 'M5', '50.50', '50.50', true),
  ]

  it('puts the counting result in open_*', () => {
    const { rows } = score(...field)
    expect(row(rows, 'Quick, Open')).toMatchObject({
      isOpenClass: true,
      ageClass: 'M5',
      openRank: 1,
      openRacePoints: 0,
      openClassPoints: 100,
    })
    expect(row(rows, 'Other, Open').openRank).toBe(2)
  })

  it('moves nobody in the age class', () => {
    const { rows } = score(...field)
    // Exactly as if the Open racers had not raced.
    expect(row(rows, 'Winner, Real')).toMatchObject({ classRank: 1, racePoints: 0, classPoints: 100 })
    expect(row(rows, 'Second, Real')).toMatchObject({ classRank: 2, racePoints: 20.2, classPoints: 80 })
  })

  it('records the age-class result as if they raced alone in it', () => {
    const { rows } = score(...field)
    // Faster than the class winner: 1st and 0.00, and the winner is also 1st.
    expect(row(rows, 'Quick, Open')).toMatchObject({ classRank: 1, racePoints: 0, classPoints: 100 })
    // Not displaced by the other Open racer: 2nd behind Winner, not 3rd.
    expect(row(rows, 'Other, Open')).toMatchObject({ classRank: 2, racePoints: 10.1, classPoints: 80 })
  })

  it('leaves class_* empty for MOP, which has no age class to score in', () => {
    const { rows } = score(racer(5, 'Class, Unknown', 'MOP', '50.00', '50.00'))
    expect(row(rows, 'Class, Unknown')).toMatchObject({
      isOpenClass: true,
      ageClass: 'MOP',
      classRank: null,
      openRank: 1,
    })
  })

  it('counts MOP as Open even without t=OP', () => {
    const { rows } = score(
      racer(6, 'Real, Age', 'M5', '50.00', '50.00'),
      racer(7, 'No, Team', 'MOP', '49.00', '49.00')
    )
    expect(row(rows, 'No, Team').isOpenClass).toBe(true)
    expect(row(rows, 'Real, Age').classRank).toBe(1)
  })
})

describe('non-finishers', () => {
  it('get no rank and no points anywhere', () => {
    const { rows } = score(
      racer(1, 'Done, Al', 'M5', '50.00', '50.00'),
      racer(2, 'Out, Bo', 'M5', '50.00', 'DNF'),
      racer(3, 'Gone, Open', 'M5', 'DSQ', '50.00', true)
    )
    expect(row(rows, 'Out, Bo')).toMatchObject({ status: 'DNF', classRank: null, racePoints: null })
    expect(row(rows, 'Gone, Open')).toMatchObject({ status: 'DSQ', classRank: null, openRank: null })
  })
})

describe('problems block the import rather than guess', () => {
  it('names a racer with no readable class', () => {
    const { rows, problems } = score(racer(9, 'Mystery, Pat', '', '50.00', '50.00'))
    expect(rows).toHaveLength(0)
    expect(problems[0]).toMatch(/Mystery, Pat/)
  })

  it('names a racer entered twice — results allows one row per name', () => {
    const { problems } = score(
      racer(1, 'Twice, Sam', 'M5', '50.00', '50.00'),
      racer(2, 'Twice , Sam', 'M5', '51.00', '51.00')
    )
    expect(problems).toEqual(['Twice , Sam appears twice.'])
  })
})

const BERNARD = fileURLToPath(
  new URL('../../../fwm-results-archive/_live-timing-races/race_306870.txt', import.meta.url)
)

describe.skipIf(!existsSync(BERNARD))('Bernard Cup 306870, the cached payload', () => {
  // In beforeAll, not here: a skipped describe still runs its own body, so reading
  // the file here fails the whole suite on GitHub, which has no archive.
  let race: ReturnType<typeof parseLiveTiming>
  let rows: ReturnType<typeof scorePreliminary>['rows']
  let problems: string[]
  beforeAll(() => {
    race = parseLiveTiming(readFileSync(BERNARD, 'utf8'))
    ;({ rows, problems } = scorePreliminary(race, GS, WC_POINTS_SCALE))
  })

  it('writes every racer', () => {
    expect(problems).toEqual([])
    expect(rows).toHaveLength(race.racers.length)
  })

  it('scores age-class racers identically with the Open racers removed', () => {
    const without = scorePreliminary(
      { ...race, racers: race.racers.filter((r) => !r.isOpenClass) },
      GS,
      WC_POINTS_SCALE
    ).rows
    for (const r of without) {
      const same = rows.find((x) => x.competitorName === r.competitorName)!
      expect([same.classRank, same.racePoints, same.classPoints]).toEqual([
        r.classRank,
        r.racePoints,
        r.classPoints,
      ])
    }
  })

  it('gives each gender’s Open group exactly one winner on 0.00', () => {
    for (const g of ['M', 'F'] as const) {
      const open = rows.filter((r) => r.isOpenClass && r.gender === g && r.openRank !== null)
      if (!open.length) continue
      expect(open.filter((r) => r.openRank === 1)).toHaveLength(1)
      expect(open.find((r) => r.openRank === 1)!.openRacePoints).toBe(0)
    }
  })
})
