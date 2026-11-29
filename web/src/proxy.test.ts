import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { config, proxy } from './proxy'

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

describe('what the proxy sees', () => {
  const seen = (url: string) => unstable_doesMiddlewareMatch({ config, url, nextConfig: {} })

  it.each([
    '/', '/members', '/members/x.png', '/admin/officers.svg', '/messages/x.jpeg', '/icons/../members',
    '/icons/x.png', '/favicon.icox', '/_next/imagex', '/api/twilio/inbound',
  ])('%s', (path) => expect(seen(path)).toBe(true))

  it('every public file is served without it', () => {
    const files = readdirSync(join(import.meta.dirname, '../public'), { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => join(f.parentPath, f.name).split('/public')[1])
    expect(files.length).toBeGreaterThan(0)
    for (const f of [...files, '/_next/static/chunks/a.js', '/_next/image']) expect(seen(f), f).toBe(false)
  })
})

describe('an image-looking address', () => {
  const on = async (host: string) =>
    (await proxy(new NextRequest(`https://${host}/members/x.png`, { headers: { host } }))).headers.get('location')

  it('is kept off the public hostnames', async () => {
    expect(await on('fwm-results.mkinthehouse.com')).toBe('https://fwm-results.mkinthehouse.com/results')
    expect(await on('fwm-messaging-optin.mkinthehouse.com')).toBe('https://fwm-messaging-optin.mkinthehouse.com/')
  })
})
