import { describe, expect, it } from 'vitest'
import type { PreliminaryRow } from '@fwm/results-engine/scorePreliminary'
import { WC_POINTS_SCALE } from '@fwm/results-engine/types'
import {
  byClassFilesFor,
  fileLabel,
  matchOfficialPeople,
  officialBlockers,
  officialPathProblem,
  seasonResultsPath,
  summariseComparison,
  type OfficialContext,
} from './official-import'

const BERNARD = '/reports/results/2026/20260307-Palisades-GS-BernardCup-1of2-ByClass.html'

describe('officialPathProblem', () => {
  it('accepts a ByClass file for the race’s date', () => {
    expect(officialPathProblem(BERNARD, '2026-03-07')).toBeNull()
  })

  it('refuses a file from another day — a wrong file imports another race', () => {
    expect(officialPathProblem(BERNARD, '2026-03-08')).toMatch(/2026-03-07, not 2026-03-08/)
  })

  it('refuses the other two views of the same race', () => {
    expect(officialPathProblem(BERNARD.replace('ByClass', 'ByGender'), '2026-03-07')).toMatch(/not an ACE/)
    expect(officialPathProblem(BERNARD.replace('ByClass', 'Overall'), '2026-03-07')).toMatch(/not an ACE/)
  })

  it('refuses anything that is not a path on the classic site', () => {
    for (const p of [
      `https://evil.example${BERNARD}`,
      `//evil.example${BERNARD}`,
      '/reports/results/2026/../../secret/20260307-x-ByClass.html',
      `${BERNARD}?x=1`,
    ]) {
      expect(officialPathProblem(p, '2026-03-07')).not.toBeNull()
    }
  })
})

describe('finding the files', () => {
  const index =
    `<a href="${BERNARD}">GS 1</a><a href="${BERNARD.replace('ByClass', 'Overall')}">o</a>` +
    `<a href="${BERNARD}">again</a>` +
    '<a href="/reports/results/2026/20260308-Palisades-GS-BernardCup-2of2-ByClass.html">GS 2</a>' +
    '<a href="/reports/results/2026/SS-BestNFinishes-ByClass.html">standings</a>'

  it('lists each ByClass file for that date once', () => {
    expect(byClassFilesFor(index, '2026-03-07')).toEqual([BERNARD])
    expect(byClassFilesFor(index, '2026-03-09')).toEqual([])
  })

  it('labels a file by its race', () => {
    expect(fileLabel(BERNARD)).toBe('Palisades GS BernardCup 1of2')
  })

  it('reads the season page by the season’s ending year', () => {
    expect(seasonResultsPath(2027)).toBe('/raceinfo/2027/results')
  })
})

describe('officialBlockers', () => {
  const ctx = (over: Partial<OfficialContext> = {}): OfficialContext => ({
    race: { status: 'preliminary', run_count: 2 },
    season: { rules_verified: true, points_scale: WC_POINTS_SCALE },
    fileTwoRuns: true,
    rowCount: 73,
    problems: [],
    ...over,
  })

  it('lets a good file through, including over an earlier official import', () => {
    expect(officialBlockers(ctx())).toEqual([])
    expect(officialBlockers(ctx({ race: { status: 'official', run_count: 2 } }))).toEqual([])
  })

  it('refuses a file whose run count disagrees with the schedule', () => {
    expect(officialBlockers(ctx({ fileTwoRuns: false })).join(' ')).toMatch(/two runs and this file has one/)
    expect(
      officialBlockers(ctx({ race: { status: 'scheduled', run_count: 1 } })).join(' ')
    ).toMatch(/one run and this file has two/)
  })

  it('refuses a canceled race, unset rules, an empty file, and passes problems through', () => {
    const out = officialBlockers(
      ctx({
        race: { status: 'canceled', run_count: 2 },
        season: { rules_verified: true, points_scale: [] },
        rowCount: 0,
        problems: ['Twice, Sam appears twice.'],
      })
    )
    expect(out.join(' ')).toMatch(/canceled/)
    expect(out.join(' ')).toMatch(/scoring rules/)
    expect(out.join(' ')).toMatch(/no racers/)
    expect(out).toContain('Twice, Sam appears twice.')
  })
})

describe('matchOfficialPeople', () => {
  const row = (name: string) => ({ competitorName: name }) as PreliminaryRow
  const people = [
    { id: 'p-mark', first_name: 'Mark', last_name: 'Hlubucek', results_first_name: null },
    { id: 'p-bob', first_name: 'Robert', last_name: 'Gunn', results_first_name: 'Bob' },
    { id: 'p-don1', first_name: 'Don', last_name: 'Smith', results_first_name: null },
    { id: 'p-don2', first_name: 'Don', last_name: 'Smith', results_first_name: null },
  ]

  it('prefers the preliminary row, which was matched by USSA number', () => {
    const [r] = matchOfficialPeople(
      [row('Smith, Don')],
      [{ competitor_name: 'Smith , Don', person_id: 'p-don2' }],
      people
    )
    expect(r).toMatchObject({ personId: 'p-don2', matchedBy: 'preliminary' })
  })

  it('falls back to a name only one person has, including their results name', () => {
    const rows = matchOfficialPeople([row('Hlubucek, Mark'), row('Gunn, Bob')], [], people)
    expect(rows.map((r) => [r.personId, r.matchedBy])).toEqual([
      ['p-mark', 'name'],
      ['p-bob', 'name'],
    ])
  })

  it('matches ACE’s other spelling to the same race’s preliminary row in the same class', () => {
    const r = { competitorName: 'Stewart, Timothy', ageClass: 'M10', isOpenClass: false } as PreliminaryRow
    const prelim = [{ competitor_name: 'Stewart, Tim', person_id: 'p-tim', age_class: 'M10', is_open_class: false }]
    expect(matchOfficialPeople([r], prelim, [])[0]).toMatchObject({ personId: 'p-tim', matchedBy: 'preliminary' })
    // Not across classes: a different class is not evidence of the same racer.
    expect(
      matchOfficialPeople([{ ...r, ageClass: 'M9' }], prelim, [])[0]!.personId
    ).toBeNull()
  })

  it('matches nobody when two people share the name', () => {
    expect(matchOfficialPeople([row('Smith, Don')], [], people)[0]).toMatchObject({
      personId: null,
      matchedBy: null,
    })
  })
})

describe('summariseComparison', () => {
  it('says when there was nothing to compare against', () => {
    expect(summariseComparison(null).hadPreliminary).toBe(false)
  })
})
