import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readAlert, redirectWithAlert } from './alerts'

const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { value: jar.get(k) } : undefined),
    set: (k: string, v: string) => jar.set(k, v),
  }),
}))
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(to)
  },
}))
const refuse = (text: string, params?: Record<string, string>) =>
  redirectWithAlert('/account', text, params).then(() => '', (e: Error) => e.message)

beforeEach(() => jar.clear())

describe('alerts', () => {
  it('never shows words from the address', async () => {
    expect(await readAlert('/account', 'Call this number')).toBeNull()
  })
  it('shows what was refused, and keeps it out of the address', async () => {
    expect(await refuse('Not a number.', { next: '/messages' })).toBe('/account?next=%2Fmessages&error=1')
    expect(await readAlert('/account', '1')).toBe('Not a number.')
  })
  it('shows it only on its own page, and only when sent there', async () => {
    await refuse('Not a number.')
    expect(await readAlert('/messages/compose', '1')).toBeNull()
    expect(await readAlert('/account', undefined)).toBeNull()
  })
  it.each(['x'.repeat(9000), '😀'.repeat(3000), '\ud800'])('fits in a cookie', async (text) => {
    await refuse(text)
    expect(encodeURIComponent(jar.get('fwm-alert')!).length).toBeLessThan(3900)
  })
  it('ignores a cookie it cannot read', async () => {
    jar.set('fwm-alert', 'nonsense')
    expect(await readAlert('/account', '1')).toBeNull()
  })
})

// Reads the source, because the failure is a page that goes back to the old way.
it('every page that takes an error in its address looks the words up', () => {
  const app = join(import.meta.dirname, '../app')
  const pages = readdirSync(app, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('page.tsx'))
    .map((f) => ({ f, source: readFileSync(join(app, f), 'utf8') }))
    .filter(({ source }) => /searchParams/.test(source) && /\berror\?: string/.test(source))
  expect(pages.length).toBeGreaterThan(5)
  for (const { f, source } of pages) {
    expect(/readAlert\(|ErrorText\(/.test(source), f).toBe(true)
    expect(source, f).not.toContain('{params.error}')
  }
})
