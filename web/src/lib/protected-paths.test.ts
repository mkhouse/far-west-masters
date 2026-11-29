import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PROTECTED, isProtectedPath } from './protected-paths'

/** Deliberately public. Adding to this list is a decision. */
const PUBLIC = ['/api', '/auth', '/opt-in', '/results', '/sign-in', '/sign-out']

describe('protected paths', () => {
  it('covers every top-level route that is not deliberately public', () => {
    const app = join(import.meta.dirname, '../app')
    const routes = readdirSync(app, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => `/${d.name}`)
      .sort()
    expect(routes).toEqual([...PUBLIC, ...PROTECTED].sort())
  })

  it.each(['/account', '/admin', '/admin/opt-ins', '/members/123'])('protects %s', (p) => {
    expect(isProtectedPath(p)).toBe(true)
  })
  it.each(['/', '/opt-in', '/results', '/sign-in', '/administrator'])('leaves %s public', (p) => {
    expect(isProtectedPath(p)).toBe(false)
  })
})
