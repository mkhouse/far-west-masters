import { describe, expect, it } from 'vitest'
import { audienceRecord } from './audience-record'
import { filterFromParams } from './member-filters'

describe('audienceRecord', () => {
  it('tells one race from another, and from the weekend', () => {
    const of = (raceIds: string[]) => JSON.stringify(audienceRecord('race', { raceIds }))
    expect(new Set([of(['sat']), of(['sun']), of(['sat', 'sun'])]).size).toBe(3)
    expect(of(['sun', 'sat'])).toBe(of(['sat', 'sun']))
  })

  it('tells one filtered list from another', () => {
    const of = (params: object) => audienceRecord('filtered', { filter: filterFromParams(params) })
    expect(of({ weekend: '2026-12-05' })).not.toEqual(of({ weekend: '2027-01-22' }))
    expect(of({ q: 'ada' })).not.toEqual(of({ q: 'grace' }))
  })

  it('ignores the order people were picked in', () => {
    expect(audienceRecord('people', { personIds: ['b', 'a'] })).toEqual({ person_ids: 'a,b' })
  })

  it('records nothing left over from another kind', () => {
    const left = { personIds: ['a'], raceIds: ['r'], filter: filterFromParams({}) }
    expect(audienceRecord('all_eligible', left)).toBeNull()
    expect(audienceRecord('race', left)).toEqual({ race_ids: 'r' })
  })
})
