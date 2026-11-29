import { describe, expect, it } from 'vitest'
import { keyword } from './keywords'

describe('keyword', () => {
  it.each(['STOP', ' Stop. ', 'unsubscribe'])('%j stops', (b) => {
    expect(keyword(b, false)).toBe('stop')
    expect(keyword(b, true)).toBe('stop')
  })
  it('takes yes as START only from somebody who opted out', () => {
    expect(keyword('Yes!', true)).toBe('start')
    expect(keyword('Yes!', false)).toBeNull()
    expect(keyword('START', false)).toBe('start')
  })
  it('leaves a sentence alone', () => expect(keyword('please stop by at 9', true)).toBeNull())
})
