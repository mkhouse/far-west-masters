import { describe, expect, it } from 'vitest'
import { ROLES, atLeast, readRole, type AppRole } from './roles'

describe('roles', () => {
  it.each([
    ['admin', ['race_day', 'processor', 'admin']],
    ['processor', ['race_day', 'processor']],
    ['race_day', ['race_day']],
    ['something else', []],
  ])('%s is at least %j', (role, satisfies) => {
    expect(ROLES.filter((needed) => atLeast(role as AppRole, needed))).toEqual(satisfies)
  })

  it.each(['owner', 'Admin', 'constructor', '', null, undefined])('reads %s as nothing', (v) =>
    expect(readRole(v)).toBeNull()
  )
})
