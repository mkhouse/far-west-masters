/**
 * The directory and the send must mean the same people by a filter.
 *
 * Written for a real bug: the send path did not know who was a current member, so
 * "Inactive" would have texted members who had renewed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveAudience } from './audiences'
import { loadDirectory } from './directory'
import { applyFilter, filterFromParams } from './member-filters'

let tables: Record<string, unknown[]> = {}

vi.mock('./supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const rows = tables[table] ?? []
      const chain: Record<string, unknown> = {
        maybeSingle: async () => ({ data: rows[0] ?? null }),
        then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows }).then(resolve),
      }
      for (const m of ['select', 'eq', 'neq', 'in', 'is', 'not', 'order']) chain[m] = () => chain
      return chain
    },
  }),
}))

const person = (id: string, over: object = {}) => ({
  id,
  first_name: 'Test',
  last_name: id,
  status: 'active_member',
  usssa: 1900001,
  phone: '+15305550101',
  email: `${id}@example.com`,
  opt_in_at: '2026-01-01T00:00:00Z',
  intro_sent_at: '2026-01-02T00:00:00Z',
  opted_out_at: null,
  sms_never: false,
  ...over,
})

const entry = (p: ReturnType<typeof person>) => ({ person_id: p.id, people: p })

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-01T20:00:00Z'), toFake: ['Date'] })
  const renewed = person('renewed')
  const lapsed = person('lapsed')
  const guest = person('guest', { status: 'temp_racer' })
  const silent = person('silent', { opt_in_at: null })
  tables = {
    people: [renewed, lapsed, guest, silent],
    membership_imports: [{ season: '2026-2027', imported_at: '2026-11-28T00:00:00Z' }],
    memberships: [{ person_id: 'renewed' }, { person_id: 'silent' }],
    seasons: [{ id: 's' }],
    races: [
      {
        id: 'r1', name: 'Race', date: '2026-12-05', discipline: 'GS', venue: 'Mammoth Mountain',
        race_entries: [renewed, guest, silent].map(entry),
      },
    ],
  }
})

const ids = (people: { id: string }[]) => people.map((p) => p.id)

describe('a filter on the send path', () => {
  it.each([
    ['active', 1, 2],
    ['inactive', 1, 1],
    ['non_members', 1, 1],
    ['all', 3, 4],
  ])('%s reaches %i of %i', async (membership, reached, considered) => {
    const filter = filterFromParams({ membership })
    const result = await resolveAudience('filtered', { filter })
    expect(result.recipientCount).toBe(reached)
    expect(result.consideredCount).toBe(considered)
    expect(applyFilter((await loadDirectory()).people, filter)).toHaveLength(considered)
  })

  it('never counts a renewed member as inactive', async () => {
    const filter = filterFromParams({ membership: 'inactive' })
    expect(ids(applyFilter((await loadDirectory()).people, filter))).toEqual(['lapsed'])
  })
})

describe('a race weekend filter', () => {
  it('selects entrants, members or not, and still applies consent', async () => {
    const filter = filterFromParams({ membership: 'all', weekend: '2026-12-05' })
    const result = await resolveAudience('filtered', { filter })
    expect(result.consideredCount).toBe(3)
    expect(result.recipientCount).toBe(2)
    expect(result.label).toBe('Racing the weekend of 2026-12-05')
  })

  it.each(['2027-01-22', 'everyone', '%'])('reaches nobody for %s, which is not offered', async (weekend) => {
    const filter = filterFromParams({ membership: 'all', weekend })
    const result = await resolveAudience('filtered', { filter })
    expect(result.consideredCount).toBe(0)
    expect(result.recipientCount).toBe(0)
  })

  it('reaches nobody through an old link once the weekend is over', async () => {
    vi.setSystemTime(new Date('2026-12-08T20:00:00Z'))
    const filter = filterFromParams({ membership: 'all', weekend: '2026-12-05' })
    expect((await resolveAudience('filtered', { filter })).recipientCount).toBe(0)
  })
})
