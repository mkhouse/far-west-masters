/** Who is let in, checked afresh on every request. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getAppUser, getOfficer, requireAppUser } from './auth'

const NOW = new Date('2026-11-29T20:00:00Z')
const DAY = 86_400_000

let user: { id: string; email?: string; email_confirmed_at?: string } | null
let tables: Record<string, Array<Record<string, unknown>>>
let calls: string[]
let cookie: string | undefined
const rpc = vi.fn()

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (cookie === undefined ? undefined : { value: cookie }) }),
}))
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`)
  },
}))
vi.mock('./supabase/server', () => ({ getUser: async () => user }))
vi.mock('./supabase/admin', () => ({
  supabaseAdmin: () => ({
    rpc,
    // Applies eq and is, so a wrong address finds nothing. `ilike` returns everything:
    // the exact comparison afterwards is what is under test.
    from: (table: string) => {
      let rows = tables[table] ?? []
      const chain: Record<string, unknown> = {
        select: () => chain,
        limit: () => chain,
        ilike: (_: string, pattern: string) => (calls.push(`ilike ${pattern}`), chain),
        eq: (k: string, v: unknown) => ((rows = rows.filter((r) => r[k] === v)), chain),
        is: (k: string, v: unknown) => ((rows = rows.filter((r) => (r[k] ?? null) === v)), chain),
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (f: (v: unknown) => unknown) => Promise.resolve({ data: rows }).then(f),
      }
      return chain
    },
  }),
}))

const invite = (over = {}) => ({
  email: 'ada@example.com',
  created_at: new Date(NOW.getTime() - DAY).toISOString(),
  account_id: 'u1',
  claimed_at: null,
  ...over,
})

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  user = { id: 'u1', email: 'Ada@Example.com', email_confirmed_at: '2026-11-01T00:00:00Z' }
  tables = { app_users: [], app_user_invites: [], people: [] }
  calls = []
  cookie = undefined
  rpc.mockReset().mockResolvedValue({ data: 'processor', error: null })
})

describe('an existing grant', () => {
  beforeEach(() => {
    tables.app_users = [{ user_id: 'u1', role: 'admin', person_id: null, people: null }]
  })

  it('stops working on the next request after it is removed', async () => {
    expect((await requireAppUser('admin')).userId).toBe('u1')
    tables.app_users = [] // removed by another admin; same session, same cookie
    await expect(requireAppUser()).rejects.toThrow('UNAUTHORIZED')
    expect(rpc).not.toHaveBeenCalled()
  })

  it('loses admin on the next request after a demotion', async () => {
    await requireAppUser('admin')
    tables.app_users[0].role = 'processor'
    await expect(requireAppUser('admin')).rejects.toThrow('FORBIDDEN')
    expect((await requireAppUser()).role).toBe('processor')
  })

  it('is nothing without a session', async () => {
    user = null
    expect(await getAppUser()).toBeNull()
  })
})

describe('a race-day account', () => {
  beforeEach(() => {
    tables.app_users = [{ user_id: 'u1', role: 'race_day', person_id: null, people: null }]
  })

  it('is let in only where it is named', async () => {
    expect((await requireAppUser('race_day')).role).toBe('race_day')
    await expect(requireAppUser()).rejects.toThrow('REDIRECT /race-day')
    await expect(requireAppUser('processor')).rejects.toThrow('REDIRECT /race-day')
    await expect(requireAppUser('admin')).rejects.toThrow('REDIRECT /race-day')
    await expect(getOfficer()).rejects.toThrow('REDIRECT /race-day')
  })

  it('gains nothing from the view-as cookie', async () => {
    for (cookie of ['admin', 'processor']) {
      await expect(requireAppUser()).rejects.toThrow('REDIRECT /race-day')
    }
  })

  it('is refused if the role is one this code does not know', async () => {
    tables.app_users[0].role = 'something-new'
    await expect(requireAppUser('race_day')).rejects.toThrow('FORBIDDEN')
  })

  it('is where an admin viewing as one ends up too', async () => {
    tables.app_users[0].role = 'admin'
    cookie = 'race_day'
    await expect(requireAppUser()).rejects.toThrow('REDIRECT /race-day')
    expect(await requireAppUser('race_day')).toMatchObject({ role: 'race_day', viewingAs: true })
  })
})

describe('viewing as a processor', () => {
  beforeEach(() => {
    tables.app_users = [{ user_id: 'u1', role: 'admin', person_id: null, people: null }]
    cookie = 'processor'
  })

  it('really refuses an admin what a processor is refused', async () => {
    await expect(requireAppUser('admin')).rejects.toThrow('FORBIDDEN')
    expect(await requireAppUser()).toMatchObject({ role: 'processor', viewingAs: true })
  })

  it('ends with the cookie', async () => {
    cookie = undefined
    expect(await requireAppUser('admin')).toMatchObject({ role: 'admin', viewingAs: false })
  })

  it('raises nobody, and does nothing to a processor', async () => {
    tables.app_users[0].role = 'processor'
    for (cookie of ['admin', 'processor']) {
      expect(await getAppUser()).toMatchObject({ role: 'processor', viewingAs: false })
    }
  })

  it('lets nobody in without a grant', async () => {
    tables.app_users = []
    expect(await getAppUser()).toBeNull()
  })
})

describe('claiming an invitation', () => {
  it('matches a lowercased address and claims as that account', async () => {
    tables.app_user_invites = [invite()]
    expect(await getAppUser()).toMatchObject({ userId: 'u1', role: 'processor' })
    expect(rpc).toHaveBeenCalledWith('claim_officer_invite', { p_user: 'u1', p_person: null })
  })

  it.each([
    ['7 days old', { created_at: new Date(NOW.getTime() - 7 * DAY).toISOString() }],
    ['older', { created_at: '2026-10-01T00:00:00Z' }],
    ['undated', { created_at: '' }],
    ['made for another account', { account_id: 'u2' }],
    ['for another address', { email: 'ada@example.org' }],
    ['already claimed', { claimed_at: '2026-11-28T00:00:00Z' }],
  ])('refuses one that is %s', async (_, over) => {
    tables.app_user_invites = [invite(over)]
    expect(await getAppUser()).toBeNull()
    expect(rpc).not.toHaveBeenCalled()
  })

  it('still works a minute before 7 days', async () => {
    tables.app_user_invites = [invite({ created_at: new Date(NOW.getTime() - 7 * DAY + 60_000).toISOString() })]
    expect(await getAppUser()).not.toBeNull()
  })

  it('refuses an address nobody has proved is theirs', async () => {
    tables.app_user_invites = [invite()]
    user = { id: 'u1', email: 'ada@example.com' }
    expect(await getAppUser()).toBeNull()
  })

  it('is refused when the database says no', async () => {
    tables.app_user_invites = [invite()]
    rpc.mockResolvedValue({ data: null, error: null })
    expect(await getAppUser()).toBeNull()
  })

  it('links only a member whose address is exactly the same', async () => {
    user = { id: 'u1', email: 'a_a@example.com', email_confirmed_at: 'x' }
    tables.app_user_invites = [invite({ email: 'a_a@example.com' })]
    tables.people = [
      { id: 'wrong', email: 'aba@example.com' },
      { id: 'right', email: 'A_A@example.com' },
    ]
    expect((await getAppUser())?.personId).toBe('right')
    expect(calls).toEqual(['ilike a\\_a@example.com'])
  })
})
