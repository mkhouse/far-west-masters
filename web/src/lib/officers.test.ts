/** Making sign-in accounts for invited officers. The access rules are in officers-db.test.ts. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { changeRole, inviteOfficer, readEmail, removeOfficer, revokeInvite } from './officers'

let existing: Array<{ user_id: string; confirmed: boolean; has_access: boolean }>
let inviteError: { code?: string; message: string } | null
let revoked: string | null
const admin = { createUser: vi.fn(), deleteUser: vi.fn(), updateUserById: vi.fn() }
const rpc = vi.fn()

vi.mock('./supabase/admin', () => ({ supabaseAdmin: () => ({ rpc, auth: { admin } }) }))

beforeEach(() => {
  existing = []
  inviteError = null
  revoked = null
  vi.spyOn(console, 'error').mockImplementation(() => {})
  rpc.mockReset().mockImplementation(async (name: string) => {
    if (name === 'officer_account') return { data: existing, error: null }
    if (name === 'invite_officer') return { data: null, error: inviteError }
    if (name === 'revoke_officer_invite') return { data: revoked, error: null }
    return { data: null, error: { code: 'P0001', message: 'The last admin cannot be removed.' } }
  })
  admin.createUser.mockReset().mockResolvedValue({ data: { user: { id: 'new' } }, error: null })
  admin.deleteUser.mockReset().mockResolvedValue({ error: null })
  admin.updateUserById.mockReset().mockResolvedValue({ error: null })
})

const go = (over = {}) =>
  inviteOfficer('actor', { email: ' Ada@Example.com ', role: 'processor', reason: 'Timing', ...over })

describe('inviting', () => {
  it('makes a confirmed account with no password, and ties the invitation to it', async () => {
    expect(await go()).toEqual({ ok: true })
    expect(admin.createUser).toHaveBeenCalledWith({ email: 'ada@example.com', email_confirm: true })
    expect(rpc).toHaveBeenCalledWith('invite_officer', {
      p_actor: 'actor', p_email: 'ada@example.com', p_role: 'processor', p_reason: 'Timing', p_account_id: 'new',
    })
  })

  it('replaces an account registered by somebody who never confirmed it', async () => {
    existing = [{ user_id: 'squatter', confirmed: false, has_access: false }]
    await go()
    expect(admin.deleteUser).toHaveBeenCalledWith('squatter')
    expect(rpc.mock.lastCall![1].p_account_id).toBe('new')
  })

  it('keeps a confirmed account but changes its password', async () => {
    existing = [{ user_id: 'returning', confirmed: true, has_access: false }]
    await go()
    const [id, change] = admin.updateUserById.mock.lastCall!
    expect(id).toBe('returning')
    expect(change.password.length).toBeGreaterThan(40)
    expect(admin.createUser).not.toHaveBeenCalled()
    expect(rpc.mock.lastCall![1].p_account_id).toBe('returning')
  })

  it('touches nothing when they already have access', async () => {
    existing = [{ user_id: 'officer', confirmed: true, has_access: true }]
    expect(await go()).toEqual({ ok: false, error: 'They already have access.' })
    expect(admin.updateUserById).not.toHaveBeenCalled()
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('stops if an existing account cannot be secured', async () => {
    existing = [{ user_id: 'returning', confirmed: true, has_access: false }]
    admin.updateUserById.mockResolvedValue({ error: { message: 'no' } })
    expect((await go()).ok).toBe(false)
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('clears up the account it made when the invitation is refused', async () => {
    inviteError = { code: 'P0001', message: 'You no longer have admin access.' }
    expect(await go()).toEqual({ ok: false, error: 'You no longer have admin access.' })
    expect(admin.deleteUser).toHaveBeenCalledWith('new')
  })

  it('never deletes an account it did not make', async () => {
    existing = [{ user_id: 'returning', confirmed: true, has_access: false }]
    inviteError = { message: 'connection lost' }
    expect((await go()).ok).toBe(false)
    expect(admin.deleteUser).not.toHaveBeenCalled()
  })

  it.each([{ reason: '  ' }, { reason: null }, { email: 'nobody' }, { email: '%@%.%' }, { email: 'a@example.com,b@example.com' }])(
    'refuses %j before doing anything',
    async (over) => {
      expect((await go(over)).ok).toBe(false)
      expect(rpc).not.toHaveBeenCalled()
      expect(admin.createUser).not.toHaveBeenCalled()
    }
  )
})

describe('revoking', () => {
  it('deletes the unused account', async () => {
    revoked = 'unused'
    expect(await revokeInvite('actor', 'ada@example.com')).toEqual({ ok: true })
    expect(admin.deleteUser).toHaveBeenCalledWith('unused')
  })

  it('leaves an account that has been used', async () => {
    await revokeInvite('actor', 'ada@example.com')
    expect(admin.deleteUser).not.toHaveBeenCalled()
  })
})

it('removing never deletes the account, and passes on what the database said', async () => {
  expect(await removeOfficer('actor', 'u')).toEqual({ ok: false, error: 'The last admin cannot be removed.' })
  expect(admin.deleteUser).not.toHaveBeenCalled()
})

it('hides database errors that were not written for an officer', async () => {
  rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied for table x' } })
  const outcome = await removeOfficer('actor', 'u')
  expect(outcome.ok === false && outcome.error).not.toContain('permission denied')
})

it.each(['owner', 'Admin', '', null, undefined])('refuses role %s before doing anything', async (role) => {
  expect(await go({ role })).toEqual({ ok: false, error: 'Choose a role.' })
  expect((await changeRole('actor', 'u', role)).ok).toBe(false)
  expect(rpc).not.toHaveBeenCalled()
})

it('invites somebody to race day messaging', async () => {
  await go({ role: 'race_day' })
  expect(rpc.mock.lastCall![1].p_role).toBe('race_day')
})

it.each([
  [' Ada@Example.com ', 'ada@example.com'],
  ['a_a@example.com', 'a_a@example.com'],
  ['a@b', null],
  ['*@example.com', null],
])('reads email %s as %s', (value, email) => expect(readEmail(value)).toBe(email))
