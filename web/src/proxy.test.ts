import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { proxy } from './proxy'

const get = (path: string) =>
  proxy(new NextRequest(`https://fwm-apps.mkinthehouse.com${path}`, { headers: { host: 'fwm-apps.mkinthehouse.com' } }))

describe('without Supabase settings', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', '')
  })
  afterEach(() => vi.unstubAllEnvs())

  it.each(['/members', '/admin/officers', '/race-day'])('%s goes to sign-in', async (path) => {
    const to = new URL((await get(path)).headers.get('location')!)
    expect([to.pathname, to.searchParams.get('next')]).toEqual(['/sign-in', path])
  })
  it.each(['/sign-in', '/opt-in', '/results'])('%s still renders', async (path) => {
    expect((await get(path)).headers.get('location')).toBeNull()
  })
})
