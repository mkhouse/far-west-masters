import { afterEach, describe, expect, it, vi } from 'vitest'
import { SESSION_SECONDS, sessionCookie } from './session-cookie'

afterEach(() => vi.unstubAllEnvs())

describe('sessionCookie', () => {
  it('overrides what Supabase asks for', () => {
    vi.stubEnv('NODE_ENV', 'production')
    expect(sessionCookie({ path: '/', httpOnly: false, sameSite: 'none', maxAge: 400 * 86_400 })).toEqual({
      path: '/', httpOnly: true, secure: true, sameSite: 'lax', maxAge: SESSION_SECONDS,
    })
  })
  it('still deletes', () => expect(sessionCookie({ maxAge: 0 }).maxAge).toBe(0))
  it('has a lifetime when none is given', () => expect(sessionCookie(undefined).maxAge).toBe(SESSION_SECONDS))
  it('works on http://localhost', () => expect(sessionCookie({}).secure).toBe(false))
})
