import { describe, expect, it } from 'vitest'
import { invitees, linkNote, searchInvitees } from './invite-search'

const person = (id: string, first_name: string, last_name: string, email: string | null = `${id}@example.com`) => ({
  id, first_name, last_name, email,
})
const list = invitees(
  [
    person('ada', 'Ada', 'Lovelace'),
    person('grace', 'Grace', 'Hopper', 'Grace@Example.com'),
    person('mary', 'Mary', 'Somerville'),
    person('emmy', 'Emmy', 'Noether'),
    person('none', 'No', 'Address', ' '),
  ],
  [{ person_id: null, email: 'grace@example.com' }, { person_id: 'mary', email: 'other@example.com' }],
  ['EMMY@example.com']
)
const get = (id: string) => list.find((p) => p.id === id)!

describe('who can be picked', () => {
  it.each([
    ['ada', null],
    ['grace', 'already has access'], // by address, whatever its case
    ['mary', 'already has access'], // by link, with another address
    ['emmy', 'already invited'],
    ['none', 'no email on file'],
  ])('%s: %s', (id, blocked) => expect(get(id).blocked).toBe(blocked))

  it('lists by name', () => expect(list[0].name).toBe('Ada Lovelace'))
})

describe('searching', () => {
  it.each([
    ['love', ['ada']],
    ['ADA LOVE', ['ada']],
    ['  hopper ', ['grace']],
    ['nobody', []],
    ['', []],
    ['   ', []],
  ])('"%s" finds %j', (q, ids) => expect(searchInvitees(list, q).map((p) => p.id)).toEqual(ids))

  it('does not search addresses, or treat anything as a pattern', () => {
    expect(searchInvitees(list, 'example.com')).toEqual([])
    expect(searchInvitees(list, '%')).toEqual([])
  })

  it('shows a short list', () => {
    const many = invitees(Array.from({ length: 30 }, (_, i) => person(`p${i}`, 'Pat', `No ${i}`)), [], [])
    expect(searchInvitees(many, 'pat')).toHaveLength(8)
  })
})

describe('what the address means', () => {
  const says = (picked: string | null, email: string) => linkNote(list, picked ? get(picked) : null, email)

  it('says who they will be linked to', () => {
    expect(says('ada', ' ADA@example.com ')).toEqual({ warn: false, text: 'Will be linked to Ada Lovelace.' })
    expect(says(null, 'ada@example.com')?.warn).toBe(false)
  })

  it('warns when the address is not the one on file', () => {
    expect(says('ada', 'ada.work@example.com')).toMatchObject({ warn: true, text: expect.stringContaining('will show this address') })
    expect(says('ada', 'emmy@example.com')).toMatchObject({ warn: true, text: expect.stringContaining('belongs to Emmy Noether') })
  })

  it('warns when that person already has access', () => {
    expect(says(null, 'grace@example.com')).toEqual({ warn: true, text: 'Grace Hopper: already has access.' })
  })

  it('says nothing about a stranger, or nothing typed', () => {
    expect(says(null, 'new@example.com')).toBeNull()
    expect(says('ada', '')).toBeNull()
  })
})
