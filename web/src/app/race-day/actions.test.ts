/** What an official's browser asks for is not what decides who is texted. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SendRefused } from '@/lib/send-message'
import { sendRaceDayText } from './actions'

const m = vi.hoisted(() => ({ requireAppUser: vi.fn(), deliver: vi.fn(), races: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireAppUser: m.requireAppUser }))
vi.mock('@/lib/race-weekend-data', () => ({ loadWeekendRaces: m.races }))
vi.mock('@/lib/send-message', () => ({ deliver: m.deliver, SendRefused: class extends Error {} }))
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { value: 'No replies.' } }) }) }) }),
  }),
}))

const race = (id: string, date: string) => ({
  id, name: id, date, discipline: 'GS', venue: 'V', eligiblePersonIds: ['p'], entrantPersonIds: ['p'],
})
const send = (race_ids: string, extra: Record<string, string> = {}) => {
  const form = new FormData()
  for (const [k, v] of Object.entries({ race_ids, body: ' Start delayed ', ...extra })) form.set(k, v)
  return sendRaceDayText(null, form)
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-05T20:00:00Z'), toFake: ['Date'] })
  m.requireAppUser.mockReset().mockResolvedValue({ userId: 'me', role: 'race_day', viewingAs: false })
  m.races.mockReset().mockResolvedValue([race('sat', '2026-12-05'), race('sun', '2026-12-06'), race('jan', '2027-01-22')])
  m.deliver.mockReset().mockResolvedValue({ messageId: 'x', sent: 28, failed: 0 })
})

describe('sendRaceDayText', () => {
  it('asks for the role and sends to the races chosen', async () => {
    expect(await send('sat,sun')).toEqual({ ok: true, message: 'Sent to 28 people.' })
    expect(m.requireAppUser).toHaveBeenCalledWith('race_day')
    expect(m.deliver.mock.lastCall![1]).toEqual({
      body: 'Start delayed', kind: 'race', raceIds: ['sat', 'sun'], category: 'race',
      purpose: 'Race day text', repliesMonitored: false, replyNotice: 'No replies.', replyPersonId: null,
    })
  })

  it('ignores every other audience a form can name', async () => {
    await send('sat', {
      audience_kind: 'all_eligible', group_id: 'g', person_ids: 'p1', series: 's', f_membership: 'all', kind: 'people',
    })
    const sent = m.deliver.mock.lastCall![1]
    expect([sent.kind, sent.groupId, sent.personIds, sent.series, sent.filter]).toEqual(['race', undefined, undefined, undefined, undefined])
  })

  it.each(['', 'jan', 'sat,jan', 'made-up'])('refuses races "%s"', async (ids) => {
    expect((await send(ids))?.ok).toBe(false)
    expect(m.deliver).not.toHaveBeenCalled()
  })

  it.each([
    ['2026-12-05T07:59:00Z', false], // 23:59 on Friday in the mountains
    ['2026-12-05T08:01:00Z', true],
    ['2026-12-07T07:59:00Z', true], // 23:59 on Sunday
    ['2026-12-07T08:01:00Z', false],
  ])('at %s: %s', async (now, allowed) => {
    vi.setSystemTime(new Date(now))
    expect((await send('sat'))?.ok).toBe(allowed)
    expect(m.deliver).toHaveBeenCalledTimes(allowed ? 1 : 0)
  })

  it('passes on a refusal, and failures', async () => {
    m.deliver.mockRejectedValueOnce(new SendRefused('Already sent.'))
    expect(await send('sat')).toEqual({ ok: false, message: 'Already sent.' })
    m.deliver.mockResolvedValueOnce({ sent: 1, failed: 2 })
    expect(await send('sat')).toEqual({ ok: false, message: 'Sent to 1 person. 2 could not be sent.' })
  })

  it('leaves an admin who is only looking to be refused by the send itself', async () => {
    vi.setSystemTime(new Date('2026-11-29T20:00:00Z'))
    m.requireAppUser.mockResolvedValue({ userId: 'me', role: 'race_day', viewingAs: true })
    m.deliver.mockRejectedValue(new SendRefused('You are viewing.'))
    expect(await send('sat')).toEqual({ ok: false, message: 'You are viewing.' })
  })
})
