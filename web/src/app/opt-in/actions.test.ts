/** No saved consent, no text. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { submitOptIn } from './actions'

const m = vi.hoisted(() => ({
  sendIntro: vi.fn(),
  member: null as Record<string, unknown> | null,
  fails: new Set<string>(),
  writes: [] as Array<[string, Record<string, unknown>]>,
}))
vi.mock('@/lib/intro', () => ({ sendIntro: m.sendIntro }))
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(to)
  },
}))
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      let op = 'select'
      const result = () => {
        if (m.fails.has(`${table}.${op}`)) return { data: null, error: { message: 'no' } }
        if (op === 'insert') return { data: { id: 's1' }, error: null }
        return { data: table === 'people' ? m.member : null, error: null }
      }
      const write = (kind: string) => (row: Record<string, unknown>) => {
        op = kind
        m.writes.push([`${table}.${kind}`, row])
        return chain
      }
      const chain: Record<string, unknown> = {
        insert: write('insert'),
        update: write('update'),
        maybeSingle: async () => result(),
        single: async () => result(),
        then: (done: (v: unknown) => unknown) => Promise.resolve(result()).then(done),
      }
      for (const k of ['select', 'eq', 'gte', 'limit']) chain[k] = () => chain
      return chain
    },
  }),
}))

const submit = async (over: Record<string, string> = {}) => {
  const form = new FormData()
  const values = {
    first_name: 'Ada', last_name: 'L', email: 'ada@example.com', phone: '(530) 555-1234', consent: 'on', ...over,
  }
  for (const [k, v] of Object.entries(values)) form.set(k, v)
  return submitOptIn(form).then(() => '', (e: Error) => e.message)
}
const wrote = (what: string) => m.writes.filter(([w]) => w === what).map(([, row]) => row)

beforeEach(() => {
  m.sendIntro.mockReset()
  m.fails.clear()
  m.writes.length = 0
  m.member = {
    id: 'p1', email: 'ada@example.com', usssa: null, opt_in_at: null,
    intro_sent_at: null, opted_out_at: null, sms_never: false,
  }
})

describe('submitOptIn', () => {
  it('records consent, links, then sends the intro', async () => {
    expect(await submit()).toBe('/opt-in?done=1')
    expect(wrote('people.update')[0]).toHaveProperty('opt_in_at')
    expect(wrote('opt_in_submissions.update')[0]).toMatchObject({ status: 'linked', person_id: 'p1' })
    expect(m.sendIntro).toHaveBeenCalledOnce()
  })

  it('sends nothing, and leaves it for an officer, when consent cannot be saved', async () => {
    m.fails.add('people.update')
    expect(await submit()).toBe('/opt-in?done=1')
    expect(wrote('opt_in_submissions.insert')[0]).toMatchObject({ status: 'pending' })
    expect(wrote('opt_in_submissions.update')).toEqual([])
    expect(m.sendIntro).not.toHaveBeenCalled()
  })

  it('does not say thank you when the submission cannot be saved', async () => {
    m.fails.add('opt_in_submissions.insert')
    expect(await submit()).toBe('/opt-in?error=save')
    expect(wrote('people.update')).toEqual([])
    expect(m.sendIntro).not.toHaveBeenCalled()
  })

  it('holds a USSA number for review without writing it to the member', async () => {
    expect(await submit({ usssa: 'E1234567' })).toBe('/opt-in?done=1')
    expect(wrote('people.update')[0]).not.toHaveProperty('usssa')
    expect(wrote('opt_in_submissions.insert')[0]).toMatchObject({ usssa: 1234567, status: 'pending' })
    expect(wrote('opt_in_submissions.update')).toEqual([])
    expect(m.sendIntro).toHaveBeenCalledOnce()
  })

  it('saves nothing for a USSA number that is not one', async () => {
    expect(await submit({ usssa: '99999999999999999999' })).toBe('/opt-in?error=usssa')
    expect(m.writes).toEqual([])
  })
})
