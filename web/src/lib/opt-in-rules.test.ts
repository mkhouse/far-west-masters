import { describe, expect, it } from 'vitest'
import { OPT_IN_LIMITS, decideOptIn, tooLong, type OptInMember } from './opt-in-rules'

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
const sub = { email: 'ada@example.com', usssa: 1234567 }

describe('decideOptIn', () => {
  it('links a member, records consent and sends the intro', () => {
    expect(decideOptIn(member(), sub, NOW)).toEqual({
      status: 'linked',
      updates: { updated_at: NOW, opt_in_at: NOW, usssa: 1234567 },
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

  it('fills in a missing email', () => {
    const d = decideOptIn(member({ email: null }), sub, NOW)
    expect(d.status).toBe('linked')
    expect(d.updates).toHaveProperty('email', 'ada@example.com')
  })

  it('treats a change of case as the same email', () => {
    expect(decideOptIn(member({ email: 'ADA@example.com' }), sub, NOW).status).toBe('linked')
  })

  it('never resets consent or an existing USSA number', () => {
    const d = decideOptIn(member({ opt_in_at: '2025-01-01', usssa: 99 }), sub, NOW)
    expect(d.updates).toEqual({ updated_at: NOW })
  })

  it.each([{ intro_sent_at: '2025-01-01' }, { sms_never: true }])('sends no intro for %o', (o) => {
    expect(decideOptIn(member(o), sub, NOW).sendIntro).toBe(false)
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
