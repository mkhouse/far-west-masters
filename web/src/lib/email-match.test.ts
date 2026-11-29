import { describe, expect, it } from 'vitest'
import { escapeLike, exactEmail, sameEmail } from './email-match'

describe('escapeLike', () => {
  it('makes every LIKE wildcard literal', () => {
    expect(escapeLike('a_b%c\\d')).toBe('a\\_b\\%c\\\\d')
  })
  it('leaves an ordinary address alone', () => {
    expect(escapeLike('ada@example.com')).toBe('ada@example.com')
  })
})

describe('sameEmail', () => {
  it('ignores case and surrounding space', () => {
    expect(sameEmail(' Ada@Example.com', 'ada@example.COM ')).toBe(true)
  })
  it.each(['%@%', '*@*', 'ad_@example.com', '*'])('does not treat %s as a pattern', (p) => {
    expect(sameEmail('ada@example.com', p)).toBe(false)
  })
  it('never matches blank to blank', () => {
    expect(sameEmail('', null)).toBe(false)
    expect(sameEmail(' ', ' ')).toBe(false)
  })
})

describe('exactEmail', () => {
  it('skips rows that only matched as a pattern', () => {
    const rows = [{ id: 1, email: 'adaxb@example.com' }, { id: 2, email: 'ADA_B@example.com' }]
    expect(exactEmail(rows, 'ada_b@example.com')?.id).toBe(2)
    expect(exactEmail(rows, '*@*')).toBeNull()
    expect(exactEmail(null, 'ada@example.com')).toBeNull()
  })
})
