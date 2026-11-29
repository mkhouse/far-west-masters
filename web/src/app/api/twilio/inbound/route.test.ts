/** STOP must always work. */
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from './route'

const m = vi.hoisted(() => ({
  signed: true,
  people: [] as Array<Record<string, unknown>> | null,
  writes: [] as Array<{ what: string; row: Record<string, unknown>; where: Record<string, unknown> }>,
  sendOne: vi.fn(),
}))
vi.mock('@/lib/sms/webhook', () => ({ verifyTwilioSignature: () => m.signed }))
vi.mock('@/lib/sms/twilio', () => ({ sendOne: m.sendOne, twilioConfig: () => ({ config: {} }) }))
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const where: Record<string, unknown> = {}
      let op = 'select'
      const result = () => {
        if (op === 'insert') return { data: { id: 'i1' } }
        return { data: table === 'people' && op === 'select' ? m.people : null, error: null }
      }
      const write = (kind: string) => (row: Record<string, unknown>) => {
        op = kind
        m.writes.push({ what: `${table}.${kind}`, row, where })
        return chain
      }
      const chain: Record<string, unknown> = {
        insert: write('insert'),
        update: write('update'),
        eq: (k: string, v: unknown) => ((where[k] = v), chain),
        maybeSingle: async () => result(),
        single: async () => result(),
        then: (done: (v: unknown) => unknown) => Promise.resolve(result()).then(done),
      }
      for (const k of ['select', 'not', 'order', 'limit']) chain[k] = () => chain
      return chain
    },
  }),
}))

const FROM = '+15305551234'
const text = (Body: string) =>
  POST(new NextRequest('https://x.test/api/twilio/inbound', { method: 'POST', body: new URLSearchParams({ From: FROM, Body, MessageSid: 'SM1' }) }))
const peopleWrites = () => m.writes.filter((w) => w.what === 'people.update')
const ada = { id: 'a', first_name: 'Ada', last_name: 'L', opted_out_at: null }
const bob = { id: 'b', first_name: 'Bob', last_name: 'L', opted_out_at: null }

beforeEach(() => {
  vi.stubEnv('SMS_FORWARD_TO_NUMBER', '+15305550000')
  m.signed = true
  m.people = [ada]
  m.writes.length = 0
  m.sendOne.mockReset()
})

describe('inbound', () => {
  it('refuses an unsigned request before writing anything', async () => {
    m.signed = false
    expect((await text('STOP')).status).toBe(403)
    expect(m.writes).toEqual([])
  })

  it.each([['one', [ada]], ['two', [ada, bob]], ['a failed lookup for', null]])(
    'records a STOP for %s on the number',
    async (_, people) => {
      m.people = people
      await text('STOP')
      expect(peopleWrites()[0].where).toEqual({ phone: FROM })
      expect(peopleWrites()[0].row.opted_out_at).toEqual(expect.any(String))
      expect(m.sendOne).not.toHaveBeenCalled()
    }
  )

  it('forwards a yes, and changes nothing, from somebody who has not opted out', async () => {
    await text('Yes')
    expect(peopleWrites()).toEqual([])
    expect(m.sendOne.mock.lastCall![2]).toContain('Ada L')
  })

  it('takes a yes as START from somebody who has', async () => {
    m.people = [{ ...ada, opted_out_at: '2026-01-01' }]
    await text('Yes')
    expect(peopleWrites()[0]).toMatchObject({ row: { opted_out_at: null }, where: { phone: FROM } })
    expect(m.sendOne).not.toHaveBeenCalled()
  })

  it('names everybody on a shared number and credits neither', async () => {
    m.people = [ada, bob]
    await text('See you at 9')
    expect(m.sendOne.mock.lastCall![2]).toContain('Ada L or Bob L')
    expect(m.writes[0].row.person_id).toBeNull()
  })
})
