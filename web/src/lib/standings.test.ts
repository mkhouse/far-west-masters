import { describe, expect, it } from 'vitest'
import { seasonStandings } from '@fwm/results-engine/seasonStandings'
import {
  pickPublications,
  standingsInput,
  statusOf,
  toDatabaseStandings,
  type ResultRecord,
} from './standings'

const row = (over: Partial<ResultRecord> & Pick<ResultRecord, 'race_id' | 'status'>): ResultRecord => ({
  person_id: 'p1',
  competitor_name: 'Stewart, Tim',
  gender: 'M',
  age_class: 'M10',
  is_open_class: false,
  total_seconds: 100,
  total_display: '1:40.00',
  class_rank: 1,
  class_points: 100,
  open_rank: null,
  open_class_points: null,
  ...over,
})

describe('which results count', () => {
  it('uses official where ACE’s file is in, preliminary otherwise, and skips a race with neither', () => {
    const picked = pickPublications(
      ['r1', 'r2', 'r3'],
      [
        { race_id: 'r1', status: 'preliminary' },
        { race_id: 'r1', status: 'official' },
        { race_id: 'r2', status: 'preliminary' },
      ]
    )
    expect([...picked]).toEqual([
      ['r1', 'official'],
      ['r2', 'preliminary'],
    ])
  })

  it('never counts a race twice — the preliminary rows of an official race are left out', () => {
    const input = standingsInput(
      [{ id: 'r1' }, { id: 'r2' }],
      [
        row({ race_id: 'r1', status: 'preliminary', class_points: 80 }),
        row({ race_id: 'r1', status: 'official', class_points: 100 }),
        row({ race_id: 'r2', status: 'preliminary', class_points: 60 }),
      ]
    )
    expect(input.results.map((r) => [r.raceId, r.classPoints])).toEqual([
      ['r1', 100],
      ['r2', 60],
    ])
    expect(input.races.map((r) => [r.raceId, r.index, r.publication])).toEqual([
      ['r1', 0, 'official'],
      ['r2', 1, 'preliminary'],
    ])
  })
})

describe('statusOf', () => {
  it('reads the status the imports store as the total', () => {
    expect(statusOf({ total_seconds: 100, total_display: '1:40.00' })).toBeNull()
    expect(statusOf({ total_seconds: '100.00', total_display: '1:40.00' })).toBeNull()
    expect(statusOf({ total_seconds: null, total_display: 'DNS' })).toBe('DNS')
    expect(statusOf({ total_seconds: null, total_display: 'DSQ' })).toBe('DSQ')
    expect(statusOf({ total_seconds: null, total_display: 'DNF' })).toBe('DNF')
  })
})

describe('toDatabaseStandings', () => {
  it('puts an Open row’s points in the open columns', () => {
    const input = standingsInput(
      [{ id: 'r1' }],
      [row({ race_id: 'r1', status: 'official', is_open_class: true, class_points: 50, open_rank: 3, open_class_points: 60 })]
    )
    const [s] = toDatabaseStandings(seasonStandings(input.races, input.results, 13).rows)
    expect(s).toMatchObject({ is_open_class: true, total_points: 60, provisional: false })
    expect(s!.entries[0]).toMatchObject({
      class_points: null,
      open_class_points: 60,
      open_class_rank: 3,
      counted: true,
      publication: 'official',
    })
  })
})
