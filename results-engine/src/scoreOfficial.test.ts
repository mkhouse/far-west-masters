/**
 * The official import's scoring, and the comparison it is reviewed against.
 *
 * Small ACE pages are written inline in ACE's own markup. The last blocks read
 * the real Bernard Cup 2026 files when the archive sits beside this repo.
 */
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import { parseAceResults } from './parseAce'
import { parseLiveTiming } from './parseLiveTiming'
import { comparePreliminary } from './comparePreliminary'
import { officialClass, scoreOfficial } from './scoreOfficial'
import { WC_POINTS_SCALE, factorsForSeason } from './types'

const GS = factorsForSeason(2026).GS

const header = (label: string) =>
  `<tr class="groupHeader"><td class="name">${label}</td></tr>`
const racer = (pos: string, name: string, r1: string, r2: string, total: string, pts = '') =>
  `<tr class="racerEntry"><td class="position">${pos}</td><td class="name">${name}</td>` +
  `<td class="run1">${r1}</td><td class="run2">${r2}</td><td class="result">${total}</td>` +
  (pts ? `<td class="racePoints">${pts}</td>` : '') +
  `</tr>`

const ace = (...rows: string[]) => parseAceResults(`<table>${rows.join('')}</table>`)
const row = (rows: ReturnType<typeof scoreOfficial>['rows'], name: string) =>
  rows.find((r) => r.competitorName === name)!

const SMALL = ace(
  header('Men Open Class'),
  racer('1', 'Quick, Open (M05)', '49.00', '49.00', '1:38.00', '0.00'),
  racer('2', 'Nosuffix, Open', '50.50', '50.50', '1:41.00', '30.92'),
  header('Men Class 5 (45-49)'),
  racer('1', 'Winner, Real', '50.00', '50.00', '1:40.00', '0.00'),
  racer('2', 'Second, Real', '51.00', '51.00', '1:42.00', '20.20'),
  racer('-', 'Out, Bo', '50.00', 'DNF', 'DNF')
)

describe('the ACE parser keeps an Open racer’s age class', () => {
  it('reads it from the name suffix and leaves the name clean', () => {
    const open = SMALL.results.find((r) => r.name === 'Quick, Open')!
    expect(open.openAgeClass).toBe('M05')
    expect(open.ageClass).toBe('MOP')
  })

  it('writes W as F', () => {
    const r = ace(header('Women Open Class'), racer('1', 'Kaiser, Libby (W06)', '1', '1', '1:43.35', '0.00'))
    expect(r.results[0]!.openAgeClass).toBe('F06')
  })

  it('leaves it null for everyone else', () => {
    expect(SMALL.results.find((r) => r.name === 'Winner, Real')!.openAgeClass).toBeNull()
  })
})

describe('scoreOfficial', () => {
  const { rows, problems, mismatches } = scoreOfficial(SMALL, GS, WC_POINTS_SCALE)

  it('stores classes without the leading zero, like the preliminary rows', () => {
    expect(officialClass('M05')).toBe('M5')
    expect(officialClass('F12')).toBe('F12')
    expect(officialClass('M80+')).toBeNull()
    expect(row(rows, 'Winner, Real').ageClass).toBe('M5')
  })

  it('agrees with every point ACE printed', () => {
    expect(mismatches).toEqual([])
    expect(problems).toEqual([])
  })

  it('gives an Open racer both results, with the age class from the suffix', () => {
    expect(row(rows, 'Quick, Open')).toMatchObject({
      ageClass: 'M5',
      isOpenClass: true,
      openRank: 1,
      openRacePoints: 0,
      // Faster than the class winner, so 1st and 0.00 as if racing alone in M5.
      classRank: 1,
      racePoints: 0,
    })
    // ...and the real winner is untouched.
    expect(row(rows, 'Winner, Real')).toMatchObject({ classRank: 1, racePoints: 0, openRank: null })
  })

  it('leaves class_* empty for an Open racer ACE printed without a suffix', () => {
    expect(row(rows, 'Nosuffix, Open')).toMatchObject({ ageClass: 'MOP', classRank: null, openRank: 2 })
  })

  it('keeps ACE’s total and marks a non-finisher', () => {
    expect(row(rows, 'Winner, Real')).toMatchObject({ totalSeconds: 100, totalDisplay: '1:40.00' })
    expect(row(rows, 'Out, Bo')).toMatchObject({ status: 'DNF', totalSeconds: null, classRank: null })
  })

  it('refuses when the factor is wrong — every point disagrees', () => {
    const wrong = scoreOfficial(SMALL, factorsForSeason(2026).SL, WC_POINTS_SCALE)
    expect(wrong.mismatches.length).toBeGreaterThan(0)
    expect(wrong.problems.join(' ')).toMatch(/race points differ/)
  })

  it('accepts the known 0.01 rounding difference', () => {
    const r = ace(
      header('Men Class 5 (45-49)'),
      racer('1', 'A, A', '50', '50', '1:40.00', '0.00'),
      racer('2', 'B, B', '51', '51', '1:42.00', '20.21')
    )
    expect(scoreOfficial(r, GS, WC_POINTS_SCALE).mismatches).toEqual([])
  })

  it('refuses a section it does not recognise, and a name used twice', () => {
    const r = ace(
      header('Snowboard'),
      racer('1', 'Board, Sam', '1', '1', '1:00.00'),
      header('Men Class 5 (45-49)'),
      racer('1', 'Twice, Sam', '50', '50', '1:40.00', '0.00'),
      racer('2', 'Twice , Sam', '51', '51', '1:42.00', '20.20')
    )
    const { problems } = scoreOfficial(r, GS, WC_POINTS_SCALE)
    expect(problems.join(' ')).toMatch(/does not recognise: "Snowboard"/)
    expect(problems.join(' ')).toMatch(/Twice, Sam appears twice/)
  })
})

describe('comparePreliminary', () => {
  const prelim = (...racers: string[]) =>
    parseLiveTiming('hN=T|hID=1' + racers.map((r) => `|b=${r}`).join(''))

  it('sorts each racer into one outcome', () => {
    const p = prelim(
      '1|m=Same, Al|s=M5|r1=50.00=0|r2=50.00=0',
      '2|m=Gone, Before|s=M5|r1=DNS=2147483607|r2=DNS=2147483607',
      '3|m=Faster, Now|s=M5|r1=50.00=0|r2=50.00=0',
      '4|m=Late, Open|s=M5|r1=50.00=0|r2=50.00=0',
      '5|m=Overturned, Dq|s=M5|r1=50.00=0|r2=DSQ=0'
    )
    const o = ace(
      header('Men Open Class'),
      racer('1', 'Late, Open (M05)', '50.00', '50.00', '1:40.00', '0.00'),
      header('Men Class 5 (45-49)'),
      racer('1', 'Same, Al', '50.00', '50.00', '1:40.00', '0.00'),
      racer('2', 'Faster, Now', '49.90', '50.00', '1:39.90', '0.00'),
      racer('3', 'Overturned, Dq', '50.00', '51.00', '1:41.00', '10.10'),
      racer('4', 'New, Entry', '52.00', '52.00', '1:44.00', '40.40')
    ).results
    const c = comparePreliminary(p, o)
    expect(c.counts).toEqual({
      identical: 1,
      dns_dropped: 1,
      removed: 0,
      added: 1,
      class_changed: 1,
      time_changed: 1,
      status_changed: 1,
    })
    expect(c.differences.map((d) => d.name).sort()).toEqual(
      ['Faster, Now', 'Late, Open', 'New, Entry', 'Overturned, Dq'].sort()
    )
  })

  it('refuses to compare when preliminary had only run 1', () => {
    const p = prelim('1|m=Early, Al|s=M5|r1=50.00=0|r2=DNS=2147483607')
    const o = ace(header('Men Class 5 (45-49)'), racer('1', 'Early, Al', '50', '50', '1:40.00', '0.00')).results
    expect(comparePreliminary(p, o).incomplete).toBe(true)
  })
})

const archive = (path: string) =>
  fileURLToPath(new URL(`../../../fwm-results-archive/${path}`, import.meta.url))
const BERNARD_ACE = archive('2026/20260307-Palisades-GS-BernardCup-1of2-ByClass.html')
const BERNARD_LT = archive('_live-timing-races/race_306870.txt')

describe.skipIf(!existsSync(BERNARD_ACE) || !existsSync(BERNARD_LT))('Bernard Cup 2026, real files', () => {
  // In beforeAll for the reason given in scorePreliminary.test.ts.
  let official: ReturnType<typeof parseAceResults>
  let scored: ReturnType<typeof scoreOfficial>
  beforeAll(() => {
    official = parseAceResults(readFileSync(BERNARD_ACE, 'latin1'))
    scored = scoreOfficial(official, GS, WC_POINTS_SCALE)
  })

  it('scores every racer, every point agreeing with ACE', () => {
    expect(scored.problems).toEqual([])
    expect(scored.rows).toHaveLength(official.results.length)
  })

  it('gives every Open racer an age class from the suffix', () => {
    const open = scored.rows.filter((r) => r.isOpenClass)
    expect(open.length).toBe(25)
    expect(open.every((r) => /^[MF]\d+$/.test(r.ageClass))).toBe(true)
    expect(row(scored.rows, 'Hejna, Ethan')).toMatchObject({ ageClass: 'M1', openRank: 3 })
  })

  it('compares with the preliminary import so that every racer is accounted for', () => {
    const prelim = parseLiveTiming(readFileSync(BERNARD_LT, 'latin1'))
    const c = comparePreliminary(prelim, official.results)
    const { added, ...fromPrelim } = c.counts
    expect(Object.values(fromPrelim).reduce((a, b) => a + b, 0)).toBe(prelim.racers.length)
    expect(c.counts.identical + c.counts.class_changed + c.counts.time_changed + c.counts.status_changed + added).toBe(
      official.results.length
    )
  })
})
