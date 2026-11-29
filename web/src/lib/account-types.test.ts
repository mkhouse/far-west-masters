/** What the officers page says, and what the Admin page lists, against what is enforced. */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GROUPS, cardsFor } from '../app/admin/cards'
import { ADMIN_ONLY } from './account-types'

const APP = join(import.meta.dirname, '../app')
const ADMIN = join(APP, 'admin')
const ADMIN_CHECK = "requireAppUser('admin')"
const source = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : '')
const areas = readdirSync(ADMIN, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)

describe('account types', () => {
  it('list every area that asks for an admin, and no other', () => {
    const enforced = areas.filter((a) =>
      readdirSync(join(ADMIN, a))
        .filter((f) => /\.tsx?$/.test(f) && !f.includes('.test.'))
        .some((f) => source(join(ADMIN, a, f)).includes(ADMIN_CHECK))
    )
    expect(ADMIN_ONLY.map((a) => a.area).sort()).toEqual(enforced.sort())
  })
})

describe('cards on the Admin page', () => {
  const links = (role: 'admin' | 'processor') =>
    cardsFor(role).flatMap((g) => g.items.map((i) => i.href))

  it.each(GROUPS.flatMap((g) => g.items).filter((i) => i.href))('$href', ({ href, adminOnly }) => {
    const page = source(join(APP, href!, 'page.tsx'))
    expect(page).toContain('requireAppUser(')
    expect(page.includes(ADMIN_CHECK)).toBe(adminOnly === true)
  })

  it('show a processor everything but the admin pages', () => {
    const hidden = links('admin').filter((href) => !links('processor').includes(href))
    expect(hidden.sort()).toEqual(['/admin/groups', '/admin/officers', '/admin/schedule', '/admin/season'])
    expect(links('processor')).toContain('/admin/results')
  })
})
