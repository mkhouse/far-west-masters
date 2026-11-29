import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { viewedRole } from './view-as'

describe('viewedRole', () => {
  it.each([
    ['admin', 'processor', 'processor'],
    ['admin', undefined, 'admin'],
    ['admin', '', 'admin'],
    ['admin', 'owner', 'admin'],
    ['admin', 'race_day', 'race_day'],
    ['race_day', 'admin', 'race_day'],
    ['race_day', 'processor', 'race_day'],
    ['processor', 'admin', 'processor'],
    ['processor', 'processor', 'processor'],
    ['processor', undefined, 'processor'],
  ] as const)('%s with %s sees as %s', (real, cookie, seen) => expect(viewedRole(real, cookie)).toBe(seen))
})

describe('texts while viewing', () => {
  const src = join(import.meta.dirname, '..')
  // Members and Twilio, not officers: neither has anyone signed in. And what they call.
  const NOT_OFFICERS = ['app/opt-in/actions.ts', 'app/api/twilio/inbound/route.ts', 'lib/intro.ts', 'lib/sms/twilio.ts']

  it('are refused by every officer file that sends one', () => {
    const senders = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.tsx?$/.test(f) && !f.includes('.test.'))
      .filter((f) => /\b(sendMany|sendOne|sendIntro)\(/.test(readFileSync(join(src, f), 'utf8')))
      .filter((f) => !NOT_OFFICERS.includes(f))
    // The check, and how many actions in that file can send.
    const refusals = Object.fromEntries(
      senders.map((f) => [
        f,
        readFileSync(join(src, f), 'utf8').match(
          /\.viewingAs\) (fail\(|return \{ ok: false, error: )NO_TEXTS_WHILE_VIEWING/g
        )?.length,
      ])
    )
    expect(refusals).toEqual({ 'app/admin/opt-ins/actions.ts': 2, 'lib/send-message.ts': 1 })
  })
})
