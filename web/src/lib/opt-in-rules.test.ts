import { describe, expect, it } from 'vitest'
import { OPT_IN_LIMITS, decideOptIn, optInErrorText, readUsssa, tooLong, type OptInMember } from './opt-in-rules'

const NOW = '2026-11-29T20:00:00.000Z'
const member = (over: Partial<OptInMember> = {}): OptInMember => ({
  email: 'ada@example.com',
  opt_in_at: null,
  intro_sent_at: null,
  opted_out_at: null,
  sms_never: false,
  usssa: null,
  ...over,
})
const sub = { email: 'ada@example.com', usssa: null }

describe('decideOptIn', () => {
  it('links a member, records consent and sends the intro', () => {
    expect(decideOptIn(member(), sub, NOW)).toEqual({
      status: 'linked',
      updates: { updated_at: NOW, opt_in_at: NOW },
      sendIntro: true,
    })
  })

  it('never clears a STOP, and changes and sends nothing', () => {
    expect(decideOptIn(member({ opted_out_at: '2026-01-01' }), sub, NOW)).toEqual({
      status: 'pending',
      updates: null,
      sendIntro: false,
    })
  })

  it('never replaces an email, but still sends the promised intro', () => {
    const d = decideOptIn(member(), { ...sub, email: 'other@example.com' }, NOW)
    expect(d.status).toBe('pending')
    expect(d.updates).not.toHaveProperty('email')
    expect(d.updates).toHaveProperty('opt_in_at', NOW)
    expect(d.sendIntro).toBe(true)
  })

  it.each([
    ['email', member({ email: null }), sub],
    ['USSA number', member(), { ...sub, usssa: 1234567 }],
  ])('never fills in a missing %s, but still records consent and sends the intro', (_, m, s) => {
    expect(decideOptIn(m, s, NOW)).toEqual({
      status: 'pending',
      updates: { updated_at: NOW, opt_in_at: NOW },
      sendIntro: true,
    })
  })

  it('treats a change of case as the same email', () => {
    expect(decideOptIn(member({ email: 'ADA@example.com' }), sub, NOW).status).toBe('linked')
  })

  it('never resets consent or an existing USSA number', () => {
    const d = decideOptIn(member({ opt_in_at: '2025-01-01', usssa: 99 }), { ...sub, usssa: 1234567 }, NOW)
    expect(d.updates).toEqual({ updated_at: NOW })
  })

  it.each([{ intro_sent_at: '2025-01-01' }, { sms_never: true }])('sends no intro for %o', (o) => {
    expect(decideOptIn(member(o), sub, NOW).sendIntro).toBe(false)
  })
})

describe('readUsssa', () => {
  it.each([['E1234567', 1234567], [' 123-4567 ', 1234567], ['', null], ['none', null]])('reads %j', (raw, n) =>
    expect(readUsssa(raw)).toBe(n)
  )
  // The long one used to lose the whole submission while saying thank you.
  it.each(['99999999999999999999', '12a4', '1.5', 'N/A'])('refuses %j', (raw) =>
    expect(readUsssa(raw)).toBeUndefined()
  )
})

describe('optInErrorText', () => {
  it('shows only our own words', () => {
    expect(optInErrorText('phone')).toMatch(/mobile number/)
    for (const name of ['Text STOP to 555', 'constructor', '', undefined]) {
      expect(optInErrorText(name)).toBeNull()
    }
  })
})

describe('tooLong', () => {
  const ok = { first_name: 'Ada', last_name: 'L', email: 'ada@example.com', phone: '5305551234', usssa: '' }
  it('accepts ordinary values and values exactly at the limit', () => {
    expect(tooLong(ok)).toBe(false)
    expect(tooLong({ ...ok, first_name: 'x'.repeat(OPT_IN_LIMITS.first_name) })).toBe(false)
  })
  it.each(Object.keys(OPT_IN_LIMITS) as (keyof typeof OPT_IN_LIMITS)[])('refuses a long %s', (k) => {
    expect(tooLong({ ...ok, [k]: 'x'.repeat(OPT_IN_LIMITS[k] + 1) })).toBe(true)
  })
})
