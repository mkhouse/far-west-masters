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
    ['processor', 'admin', 'processor'],
    ['processor', 'processor', 'processor'],
    ['processor', undefined, 'processor'],
  ] as const)('%s with %s sees as %s', (real, cookie, seen) => expect(viewedRole(real, cookie)).toBe(seen))
})

describe('texts while viewing', () => {
  const app = join(import.meta.dirname, '../app')
  // Members and Twilio, not officers: neither has anyone signed in.
  const NOT_OFFICERS = ['opt-in/actions.ts', 'api/twilio/inbound/route.ts']

  it('are refused by every officer file that sends one', () => {
    const senders = readdirSync(app, { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.tsx?$/.test(f) && !f.includes('.test.'))
      .filter((f) => /\b(sendMany|sendOne|sendIntro)\(/.test(readFileSync(join(app, f), 'utf8')))
      .filter((f) => !NOT_OFFICERS.includes(f))
    // The check, and how many actions in that file can send.
    const refusals = Object.fromEntries(
      senders.map((f) => [
        f,
        readFileSync(join(app, f), 'utf8').match(
          /\.viewingAs\) (fail\(|return \{ ok: false, error: )NO_TEXTS_WHILE_VIEWING/g
        )?.length,
      ])
    )
    expect(refusals).toEqual({ 'admin/opt-ins/actions.ts': 2, 'messages/compose/send.ts': 1 })
  })
})
