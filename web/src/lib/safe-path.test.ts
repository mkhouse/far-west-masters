import { describe, expect, it } from 'vitest'
import { safePath } from './safe-path'

describe('safePath', () => {
  it.each(['/', '/messages', '/messages/compose?audience=people&person=1#top'])('keeps %s', (p) => {
    expect(safePath(p, '/account')).toBe(p)
  })
  it.each([
    '', null, undefined, 'messages', 'https://evil.example', '//evil.example',
    '/\\evil.example', '\\\\evil.example', '/\t/evil.example', '/\n/evil.example',
    ' /messages', 'javascript:alert(1)',
  ])('refuses %j', (p) => {
    expect(safePath(p, '/account')).toBe('/account')
  })
})
