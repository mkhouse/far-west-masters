/** Linking acts on the member the officer was looking at, or not at all. */
import { beforeEach, expect, it, vi } from 'vitest'
import { linkSubmission } from './actions'

const m = vi.hoisted(() => ({ writes: [] as string[], sendIntro: vi.fn(async () => ({ error: null })) }))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('@/lib/auth', () => ({
  requireAppUser: async () => ({ userId: 'u', email: 'o@example.com', viewingAs: false }),
}))
vi.mock('@/lib/intro', () => ({ sendIntro: m.sendIntro }))
vi.mock('@/lib/opt-in-review', async (original) => ({
  ...(await original<object>()),
  getSubmission: async () => ({
    id: 's1', created_at: '2026-11-01', email: 'ada@example.com', usssa: null, phone: '+15305550101', phone_raw: '',
  }),
  findMatch: async () => ({
    matchedBy: 'phone',
    person: {
      id: 'p2', first_name: 'Ada', last_name: 'L', phone: '+15305550101', email: 'ada@example.com',
      usssa: null, opt_in_at: null, intro_sent_at: null, opted_out_at: null, sms_never: false,
    },
  }),
}))
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const chain = {
        update: () => (m.writes.push(table), chain),
        eq: async () => ({ error: null }),
      }
      return chain
    },
  }),
}))

const link = (person?: string) => {
  const form = new FormData()
  form.set('submission_id', 's1')
  if (person) form.set('person_id', person)
  return linkSubmission(form)
}
beforeEach(() => {
  m.writes.length = 0
  m.sendIntro.mockClear()
})

it('links the member shown', async () => {
  expect(await link('p2')).toMatchObject({ ok: true })
  expect(m.writes).toEqual(['people', 'opt_in_submissions'])
  expect(m.sendIntro).toHaveBeenCalledOnce()
})

it.each(['p1', undefined])('changes and sends nothing when the page showed %s', async (shown) => {
  expect(await link(shown)).toMatchObject({ ok: false })
  expect(m.writes).toEqual([])
  expect(m.sendIntro).not.toHaveBeenCalled()
})
