import { describe, expect, it } from 'vitest'
import { isTooSoon, isUnknownAddress, signInErrorName, signInErrorText } from './sign-in-errors'

describe('signInErrorName', () => {
  // "{}" is the one that happened, on 2 November 2026.
  it.each(['{}', '', '   ', 'null', null, undefined, '535 "5.7.8 Error: authentication failed"'])(
    'says only that sending failed for %j',
    (raw) => expect(signInErrorName(raw)).toBe('send_failed')
  )
  it('keeps the two an officer can act on', () => {
    expect(signInErrorName('email rate limit exceeded')).toBe('rate_limited')
    expect(signInErrorName('Unable to validate email address: invalid format')).toBe('bad_email')
  })
})

describe('signInErrorText', () => {
  it('says whose problem it is, and where the answer is kept', () => {
    expect(signInErrorText('send_failed')).toMatch(/not with your address.*RUNBOOK/)
  })
  it.each(['Call 555 to unlock your account', 'constructor', '__proto__', '', undefined])(
    'shows nothing for %j',
    (name) => expect(signInErrorText(name)).toBeNull()
  )
})

describe('isTooSoon', () => {
  it.each([
    'For security purposes, you can only request this after 48 seconds.',
    'For security purposes, you can only request this once every 60 seconds',
  ])('hides %j, which only an officer is ever told', (message) =>
    expect(isTooSoon({ message })).toBe(true)
  )
  it.each(['email rate limit exceeded', '{}', undefined])('still reports %j', (message) =>
    expect(isTooSoon({ message })).toBe(false)
  )
})

describe('isUnknownAddress', () => {
  it.each([
    { code: 'otp_disabled', message: 'Signups not allowed for otp' },
    { code: 'signup_disabled', message: 'Signups not allowed for this instance' },
    { message: 'Signups not allowed for otp' },
  ])('hides %j, which would say who is an officer', (error) =>
    expect(isUnknownAddress(error)).toBe(true)
  )

  it.each([
    { code: 'over_email_send_rate_limit', message: 'Email rate limit exceeded' },
    { code: 'unexpected_failure', message: 'Error sending magic link email' },
    { message: '{}' },
    {},
  ])('still reports %j', (error) => expect(isUnknownAddress(error)).toBe(false))
})
