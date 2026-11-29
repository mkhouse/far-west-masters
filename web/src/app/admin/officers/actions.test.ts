/** Every way to change access asks for an admin first, on the server. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as actions from './actions'

const requireAppUser = vi.hoisted(() => vi.fn())
const lib = vi.hoisted(() => ({
  inviteOfficer: vi.fn(),
  revokeInvite: vi.fn(),
  changeRole: vi.fn(),
  removeOfficer: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireAppUser }))
vi.mock('@/lib/officers', () => ({ ...lib, readRole: (v: unknown) => v }))

beforeEach(() => {
  requireAppUser.mockReset()
  for (const f of Object.values(lib)) f.mockReset().mockResolvedValue({ ok: true })
})

describe('officer actions', () => {
  it('are exactly the four tested here', () => {
    expect(Object.keys(actions).sort()).toEqual(Object.keys(lib).sort())
  })

  it.each(Object.keys(lib) as Array<keyof typeof lib>)('%s does nothing for a processor', async (name) => {
    requireAppUser.mockRejectedValue(new Error('FORBIDDEN'))
    await expect(actions[name](null, new FormData())).rejects.toThrow('FORBIDDEN')
    expect(requireAppUser).toHaveBeenCalledWith('admin')
    expect(lib[name]).not.toHaveBeenCalled()
  })

  it.each(Object.keys(lib) as Array<keyof typeof lib>)('%s acts as whoever is signed in', async (name) => {
    requireAppUser.mockResolvedValue({ userId: 'me' })
    const form = new FormData()
    form.set('actor', 'somebody-else')
    await actions[name](null, form)
    expect(lib[name].mock.lastCall![0]).toBe('me')
  })

  it('the page asks too, before reading anything', () => {
    const page = readFileSync(join(import.meta.dirname, 'page.tsx'), 'utf8')
    const body = page.slice(page.indexOf('export default'))
    expect(body.indexOf("await requireAppUser('admin')")).toBeGreaterThan(0)
    expect(body.indexOf("await requireAppUser('admin')")).toBeLessThan(body.indexOf('loadOfficers()'))
  })
})
