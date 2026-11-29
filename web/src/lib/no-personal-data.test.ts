/**
 * This repository is public. Nothing here may come from a member file.
 *
 * Catches email addresses, phone numbers and US Ski & Snowboard numbers that are not
 * invented or a business's own. It cannot catch a name or a medical note: see "No real
 * people in the code" in RUNBOOK.md.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '../../..')

/** Published by a club or a resort, not personal. */
const BUSINESS_EMAIL = /@(farwestmasters\.org|mammothresorts\.com|vailresorts\.com)$/
const BUSINESS_PHONES = new Set(['7609340642', '5304527188', '5305623233', '8006266684'])

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi
/** Separated, or with a country code, or ten bare digits that could be dialled. */
const PHONE = /(?<![\d.\w-])(?:\+?1[-. ]?)?\(?([2-9]\d{2})\)?[-. ]?([2-9]\d{2})[-. ]?(\d{4})(?![\d\w])/g
const MEMBER_NUMBER = /(?<![\w])[FXEP](\d{7})(?!\w)/g

export function personalDetails(text: string): string[] {
  const found: string[] = []
  for (const [address] of text.matchAll(EMAIL)) {
    const a = address.toLowerCase()
    if (/@(.+\.)?example\.(com|org)$/.test(a) || BUSINESS_EMAIL.test(a)) continue
    found.push(address)
  }
  for (const [whole, area, exchange, line] of text.matchAll(PHONE)) {
    if (exchange === '555' || BUSINESS_PHONES.has(area + exchange + line)) continue
    found.push(whole)
  }
  for (const [whole, digits] of text.matchAll(MEMBER_NUMBER)) {
    if (/^19000\d\d$/.test(digits) || digits === '1234567' || digits === '9999999') continue
    found.push(whole)
  }
  return found
}

/** Exact strings that look personal and are not. Say why beside each. */
const ALLOWED = new Set<string>([
  // live-timing's code for a run with no time.
  '2147483607',
])

describe('no personal details in a public repository', () => {
  it('finds none in any tracked file', () => {
    const files = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' })
      .split('\0')
      .filter((f) => f && !/package-lock\.json$|\.(png|jpe?g|svg|ico|pdf)$|no-personal-data\.test\.ts$/.test(f))
    expect(files.length).toBeGreaterThan(100)

    const problems = files
      .filter((f) => existsSync(join(ROOT, f)))
      .flatMap((f) =>
        personalDetails(readFileSync(join(ROOT, f), 'utf8'))
          .filter((d) => !ALLOWED.has(d))
          .map((d) => `${f}: ${d}`)
      )
    expect(problems).toEqual([])
  })

  // Built from pieces, so this file does not trip a scan of itself.
  it.each([
    ['someone', '@', 'gmail.com'].join(''),
    ['650', '283', '9999'].join('-'),
    ['(801) ', '444-', '1234'].join(''),
    ['+1', '415', '412', '9999'].join(''),
    ['775', '225', '9999'].join(''),
    ['F', '5123456'].join(''),
  ])('catches %s', (value) => {
    expect(personalDetails(`x ${value} y`)).toEqual([value])
  })

  it.each(['ada@example.com', '+15305551234', '(530) 555-0101', 'F1900001', 'membership@farwestmasters.org'])(
    'allows %s',
    (value) => expect(personalDetails(`x ${value} y`)).toEqual([])
  )
})
