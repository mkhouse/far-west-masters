/** The send itself: what is refused, what is recorded, and in what order. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deliver, SendRefused, type OutgoingMessage } from './send-message'

const log: Array<[string, string, unknown?]> = []
const sendMany = vi.hoisted(() => vi.fn())
let entries: unknown[]
/** What record_message answers. */
let answer: { data: unknown; error: { message: string } | null }
/** The officer found, if any. */
let contact: { phone: string } | null
let peopleFilters: unknown[][]

vi.mock('./sms/twilio', () => ({ sendMany, twilioConfig: () => ({ config: {} }) }))
vi.mock('./supabase/admin', () => ({
  supabaseAdmin: () => ({
    rpc: async (name: string, { p_message, p_window_minutes }: Record<string, unknown>) => {
      log.push([name, `${p_window_minutes}`, p_message])
      return answer
    },
    from: (table: string) => {
      const rows =
        table === 'race_entries' ? entries
        : table === 'races' ? [{ id: 'r1', name: 'Race', date: '2026-12-05' }]
        : []
      const chain: Record<string, unknown> = {
        insert: (v: unknown) => (log.push([table, 'insert', v]), chain),
        update: (v: unknown) => (log.push([table, 'update', v]), chain),
        eq: (...a: unknown[]) => (
          table === 'people' && peopleFilters.push(a), chain
        ),
        maybeSingle: async () => ({
          data: table === 'people' ? contact : null,
        }),
        then: (f: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(f),
      }
      for (const k of ['select', 'is', 'in', 'not', 'gte', 'limit', 'order']) chain[k] = () => chain
      return chain
    },
  }),
}))

const person = (id: string, over = {}) => ({
  id, phone: `+1530555010${id}`, opted_out_at: null, sms_never: false,
  opt_in_at: '2026-01-01', intro_sent_at: '2026-01-02', ...over,
})
const entry = (id: string, over = {}) => ({ person_id: id, people: person(id, over) })
const me = { userId: 'u', email: 'ada@example.com', role: 'race_day', viewingAs: false, personId: null, name: null } as const
const message = (over: Partial<OutgoingMessage> = {}): OutgoingMessage => ({
  body: 'Start delayed', kind: 'race', raceIds: ['r1'], category: 'race', purpose: 'Race day text',
  repliesMonitored: false, replyNotice: 'Replies not monitored.', replyPersonId: null, ...over,
})

beforeEach(() => {
  log.length = 0
  contact = null
  peopleFilters = []
  answer = { data: { id: 'm1', duplicate: false }, error: null }
  entries = [entry('1'), entry('2'), entry('1')]
  sendMany.mockReset().mockImplementation(async (_, to: Array<{ personId: string; phone: string }>) => {
    log.push(['twilio', 'send'])
    return to.map((t) => ({ personId: t.personId, to: t.phone, sid: `S${t.personId}`, status: 'queued' }))
  })
})

describe('deliver', () => {
  it('records the message, then sends, then records each recipient against it', async () => {
    expect(await deliver(me, message())).toEqual({ messageId: 'm1', sent: 2, failed: 0 })
    expect(log.map(([t, a]) => `${t} ${a}`)).toEqual([
      'record_message 10', 'twilio send', 'message_recipients insert', 'messages update',
    ])
    expect(log[0][2]).toMatchObject({
      body: 'Start delayed', audience_kind: 'race', audience: { race_ids: 'r1' },
      created_by: 'u', sent_by: 'ada@example.com', status: 'sending', bypassed_consent_gate: false,
    })
    expect(log[2][2]).toEqual([
      expect.objectContaining({ message_id: 'm1', person_id: '1', phone: '+15305550101', twilio_sid: 'S1' }),
      expect.objectContaining({ message_id: 'm1', person_id: '2' }),
    ])
    expect(log[3][2]).toMatchObject({ status: 'sent' })
  })

  it('adds the reply notice and the opt-out line', async () => {
    await deliver(me, message())
    const text = sendMany.mock.lastCall![2]
    expect(text).toContain('Start delayed')
    expect(text).toContain('Replies not monitored.')
    expect(text).toContain('Text STOP to stop')
  })

  it.each([
    { opt_in_at: null }, { intro_sent_at: null }, { opted_out_at: '2026-02-01' }, { sms_never: true }, { phone: null },
  ])('never texts somebody with %j', async (over) => {
    entries = [entry('1'), entry('2', over)]
    await deliver(me, message())
    expect(sendMany.mock.lastCall![1]).toEqual([{ personId: '1', phone: '+15305550101' }])
  })

  it.each([
    ['viewing as another role', {}, { viewingAs: true }, 'viewing'],
    ['an empty message', { body: '' }, {}, 'empty'],
    ['an unfilled blank', { body: 'Meet at {venue}' }, {}, 'blanks'],
    ['a message too long', { body: 'x'.repeat(1000) }, {}, ''],
    ['no races', { raceIds: [] }, {}, 'nobody'],
  ])('refuses %s, writing and sending nothing', async (_, over, user, says) => {
    const refusal = await deliver({ ...me, ...user }, message(over)).catch((e) => e)
    expect(refusal).toBeInstanceOf(SendRefused)
    expect(refusal.message).toContain(says)
    expect(log).toEqual([])
  })

  it('sends nothing when the database says it was just sent', async () => {
    answer = { data: { id: 'earlier', duplicate: true }, error: null }
    await expect(deliver(me, message())).rejects.toThrow('/messages/earlier')
    expect(log.map(([t]) => t)).toEqual(['record_message'])
  })

  it.each([
    ['fails', { data: null, error: { message: 'no' } }],
    ['answers nothing', { data: null, error: null }],
  ])('sends nothing when recording %s', async (_, a) => {
    answer = a
    await expect(deliver(me, message())).rejects.toThrow('Could not record')
    expect(log.map(([t]) => t)).toEqual(['record_message'])
  })

  it('counts what Twilio refused', async () => {
    sendMany.mockResolvedValue([{ personId: '1', to: '+15305550101', error: 'no' }])
    expect(await deliver(me, message())).toEqual({ messageId: 'm1', sent: 0, failed: 1 })
    expect(log.at(-1)![2]).toMatchObject({ status: 'failed' })
  })

  it('forwards replies to an officer', async () => {
    contact = { phone: '+15305550199' }
    await deliver(me, message({ replyPersonId: 'o1' }))
    expect(peopleFilters).toEqual([['status', 'officer'], ['id', 'o1']])
    expect(log[0][2]).toMatchObject({ reply_forward_to: '+15305550199', reply_forward_person_id: 'o1' })
  })

  it('refuses to forward replies to anybody else', async () => {
    await expect(deliver(me, message({ replyPersonId: 'p1' }))).rejects.toThrow(SendRefused)
    expect(log).toEqual([])
  })
})
