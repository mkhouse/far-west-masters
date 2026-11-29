import { describe, expect, it } from 'vitest'
import { inviteAge, inviteExpired } from './invitations'

const now = new Date('2026-11-29T20:00:00Z')
const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString()

describe('invitations', () => {
  it.each([
    [0, false],
    [7 * 24 - 1, false],
    [7 * 24, true],
    [300, true],
  ])('%i hours old: expired %s', (h, expired) => expect(inviteExpired(ago(h), now)).toBe(expired))

  it('treats an unreadable date as expired', () => expect(inviteExpired('nonsense', now)).toBe(true))

  it.each([
    [1, 'today'],
    [30, 'yesterday'],
    [80, '3 days ago'],
  ])('%i hours reads as %s', (h, age) => expect(inviteAge(ago(h), now)).toBe(age))
})
