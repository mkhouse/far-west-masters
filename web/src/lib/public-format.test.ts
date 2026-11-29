import { describe, expect, it } from 'vitest'
import {
  compareGroups,
  groupLabel,
  groupResults,
  raceState,
  raceTitle,
  shortDate,
  standingRank,
  type PublicResult,
} from './public-format'

const r = (over: Partial<PublicResult> & { competitor_name: string }): PublicResult => ({
  id: over.competitor_name,
  gender: 'M',
  age_class: 'M5',
  is_open_class: false,
  run1: '50.00',
  run2: '50.00',
  total_seconds: 100,
  total_display: '1:40.00',
  class_rank: 1,
  race_points: 0,
  class_points: 100,
  open_rank: null,
  open_race_points: null,
  open_class_points: null,
  ...over,
})

describe('groups', () => {
  it('orders men then women, classes by number, Open last', () => {
    expect(['FOpen', 'M10', 'MOpen', 'F2', 'M9', 'M1'].sort(compareGroups)).toEqual([
      'M1', 'M9', 'M10', 'MOpen', 'F2', 'FOpen',
    ])
  })

  it('labels classes with the ages ACE prints', () => {
    expect(groupLabel('M5')).toBe('Men Class 5 (45–49)')
    expect(groupLabel('F8')).toBe('Women Class 8 (60–64)')
    expect(groupLabel('M12')).toBe('Men Class 12 (80–84)')
    expect(groupLabel('M13')).toBe('Men Class 13 (85–89)')
    expect(groupLabel('M1')).toBe('Men Class 1 (18–29)')
    expect(groupLabel('FOpen')).toBe('Women Open Class')
  })
})

describe('groupResults', () => {
  it('shows an Open racer once, under Open, with the Open result', () => {
    const [g, ...rest] = groupResults([
      r({ competitor_name: 'Quick, Open', is_open_class: true, class_rank: 1, class_points: 100, open_rank: 3, open_race_points: '12.3', open_class_points: 60 }),
    ])
    expect(rest).toEqual([])
    expect(g!.label).toBe('Men Open Class')
    expect(g!.lines[0]).toMatchObject({ place: '3', classPoints: '60', racePoints: '12.30', ageClass: 'M5' })
  })

  it('marks ties, and puts non-finishers after finishers', () => {
    const [g] = groupResults([
      r({ competitor_name: 'Z, Out', total_seconds: null, total_display: 'DNF', class_rank: null, race_points: null, class_points: null }),
      r({ competitor_name: 'C, C', class_rank: 3 }),
      r({ competitor_name: 'B, B', class_rank: 1 }),
      r({ competitor_name: 'A, A', class_rank: 1 }),
    ])
    expect(g!.lines.map((l) => [l.place, l.name, l.total])).toEqual([
      ['1(t)', 'A, A', '1:40.00'],
      ['1(t)', 'B, B', '1:40.00'],
      ['3', 'C, C', '1:40.00'],
      ['–', 'Z, Out', 'DNF'],
    ])
  })

  it('leaves out racers who never started, but not one who skied run 1', () => {
    const none = { total_seconds: null, total_display: 'DNS', class_rank: null, race_points: null, class_points: null }
    const groups = groupResults([
      r({ competitor_name: 'Never, Came', run1: 'DNS', run2: 'DNS', ...none }),
      r({ competitor_name: 'One, Run', run1: '50.00', run2: 'DNS', ...none }),
    ])
    expect(groups[0]!.lines.map((l) => l.name)).toEqual(['One, Run'])
  })
})

describe('races', () => {
  it('says what state a race is in', () => {
    expect(raceState({ status: 'official', date: '2026-01-01' }, '2026-02-01')).toBe('official')
    expect(raceState({ status: 'scheduled', date: '2026-03-01' }, '2026-02-01')).toBe('upcoming')
    expect(raceState({ status: 'scheduled', date: '2026-02-01' }, '2026-02-01')).toBe('awaiting')
  })

  it('formats dates and names without a timezone moving the day', () => {
    expect(shortDate('2026-03-07')).toBe('Sat, Mar 7')
    expect(raceTitle('Alpine SL - March 05, 2027 (1 of 2)')).toBe('Alpine SL (1 of 2)')
    expect(standingRank('3(t)')).toBe(3)
    expect(standingRank(null)).toBe(9999)
  })
})
