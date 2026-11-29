import { describe, expect, it } from 'vitest'
import { mayText, raceDay, raceDayChoices } from './race-day'
import type { WeekendRace } from './race-weekends'

const race = (id: string, date: string, reach = 2, entered = 3): WeekendRace => ({
  id, name: `Race ${id}`, date, discipline: 'GS', venue: 'Mammoth Mountain',
  eligiblePersonIds: Array.from({ length: reach }, (_, i) => `p${i}`),
  entrantPersonIds: Array.from({ length: entered }, (_, i) => `p${i}`),
})
const DEC = [race('sat', '2026-12-05'), race('sun', '2026-12-06')]
const SEASON = [...DEC, race('jan', '2027-01-22')]
const why = (races: WeekendRace[], today: string) => {
  const day = raceDay(races, today)
  return day.open ? 'open' : day.reason
}

describe('raceDay', () => {
  it.each(['2026-12-05', '2026-12-06', '2027-01-22'])('is open on %s', (d) => expect(why(SEASON, d)).toBe('open'))

  it.each([
    ['2026-12-04', 'The next is Sat 5 December, Mammoth Mountain.'],
    ['2026-12-07', 'The next is Fri 22 January, Mammoth Mountain.'],
    ['2027-01-23', 'no more races'],
  ])('is closed on %s: %s', (d, says) => expect(why(SEASON, d)).toContain(says))

  it('says when there is no schedule, no roster, or nobody opted in', () => {
    expect(why([], '2026-12-05')).toContain('no more races')
    expect(why([race('a', '2026-12-05', 0, 0)], '2026-12-05')).toContain('has not been imported')
    expect(why([race('a', '2026-12-05', 0, 5)], '2026-12-05')).toContain('opted in')
  })

  it('offers the whole weekend, as counts', () => {
    const day = raceDay(SEASON, '2026-12-05')
    const choices = day.open ? raceDayChoices(day.weekend) : []
    expect(choices.map((c) => c.raceIds)).toEqual([['sat', 'sun'], ['sat'], ['sun']])
    expect(choices[0]).toEqual({ label: 'Everyone racing this weekend', raceIds: ['sat', 'sun'], reach: 2, entered: 3 })
    expect(JSON.stringify(choices)).not.toContain('p0')
  })
})

describe('mayText', () => {
  const sat = raceDay(SEASON, '2026-12-05')
  it.each([
    [['sat'], true],
    [['sun'], true],
    [['sat', 'sun'], true],
    [[], false],
    [['jan'], false],
    [['sat', 'jan'], false],
    [['made-up'], false],
  ])('%j on Saturday: %s', (ids, ok) => expect(mayText(sat, ids)).toBe(ok))

  it('nothing on any other day', () => {
    expect(mayText(raceDay(SEASON, '2026-12-07'), ['sat'])).toBe(false)
  })
})
