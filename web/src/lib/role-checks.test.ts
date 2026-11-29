/**
 * A race-day account is refused everywhere that does not name it.
 *
 * Reads the source, because the failure is a file that forgets: every page and every
 * server action is found, so a new one fails here until it checks.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const APP = join(import.meta.dirname, '../app')
const files = readdirSync(APP, { recursive: true, encoding: 'utf8' }).filter(
  (f) => /\.tsx?$/.test(f) && !f.includes('.test.')
)
const read = (f: string) => readFileSync(join(APP, f), 'utf8')
const PUBLIC = /^(opt-in|results|sign-in)\//

describe('pages', () => {
  it.each(files.filter((f) => /(^|\/)page\.tsx$/.test(f) && !PUBLIC.test(f)))('%s', (f) => {
    const body = read(f).slice(read(f).indexOf('export default'))
    const check = /await (requireAppUser|getOfficer)\(([^)]*)\)/.exec(body)
    expect(check, 'checks the grant').not.toBeNull()
    // Nothing is read before the check.
    expect(body.slice(0, check!.index)).not.toMatch(/supabaseAdmin|\bload[A-Z]\w*\(/)
    expect(check![2] === "'race_day'").toBe(f === 'race-day/page.tsx')
  })
})

describe('server actions', () => {
  const actions = files
    .filter((f) => /^'use server'/.test(read(f)) && !PUBLIC.test(f))
    .flatMap((f) =>
      read(f)
        .split(/(?=^export async function )/m)
        .slice(1)
        .map((source) => ({ name: `${f} ${/function (\w+)/.exec(source)![1]}`, source }))
    )

  it('are found', () => expect(actions.length).toBeGreaterThan(25))

  it.each(actions)('$name', ({ name, source }) => {
    const check = /await requireAppUser\(([^)]*)\)/.exec(source)
    expect(check, 'checks the grant').not.toBeNull()
    expect(source.slice(0, check!.index)).not.toContain('supabaseAdmin()')
    expect(check![1] === "'race_day'").toBe(
      ['race-day/actions.ts sendRaceDayText', 'view-as-actions.ts stopViewing'].includes(name)
    )
  })
})

it('only the header asks for a grant without deciding on a role', () => {
  expect(files.filter((f) => /\bgetAppUser\(/.test(read(f)))).toEqual(['app-header.tsx'])
})

it('the race-day page and form never see a person', () => {
  for (const f of ['race-day/page.tsx', 'race-day/race-day-form.tsx']) {
    expect(read(f)).not.toMatch(/from\('people'\)|PersonIds|\.phone|\.email|_name/)
  }
})
