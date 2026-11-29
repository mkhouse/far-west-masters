import { sameEmail } from './email-match'

/** Finding a member to invite. Pure, and safe in a browser. Admins only see the list. */

export interface Invitee {
  id: string
  name: string
  email: string | null
  /** Why they cannot be picked, or null. */
  blocked: string | null
}

const VISIBLE = 8

export function searchInvitees(people: Invitee[], query: string): Invitee[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  return people.filter((p) => p.name.toLowerCase().includes(q)).slice(0, VISIBLE)
}

/**
 * What inviting this address will mean for their member record, or null with nothing to
 * say. The link is made by email when they first sign in, so a different address means
 * their texts are logged under that address rather than their name.
 */
export function linkNote(
  people: Invitee[],
  picked: Invitee | null,
  email: string
): { warn: boolean; text: string } | null {
  if (!email.trim()) return null
  const match = people.find((p) => sameEmail(p.email, email))
  if (picked && match?.id !== picked.id) {
    return {
      warn: true,
      text: `This is not the address on file for ${picked.name}, so they will not be linked to their member record${
        match ? `. It belongs to ${match.name}` : ' and texts they send will show this address'
      }.`,
    }
  }
  if (match?.blocked) return { warn: true, text: `${match.name}: ${match.blocked}.` }
  if (match) return { warn: false, text: `Will be linked to ${match.name}.` }
  return null
}

/** The list for the form: who is on file, and which of them cannot be picked. */
export function invitees(
  people: Array<{ id: string; first_name: string; last_name: string; email: string | null }>,
  officers: Array<{ person_id: string | null; email: string }>,
  openInvites: string[]
): Invitee[] {
  return people
    .map((p) => ({
      id: p.id,
      name: `${p.first_name} ${p.last_name}`.trim(),
      email: p.email,
      blocked: officers.some((o) => o.person_id === p.id || sameEmail(o.email, p.email))
        ? 'already has access'
        : openInvites.some((e) => sameEmail(e, p.email))
          ? 'already invited'
          : p.email?.trim()
            ? null
            : 'no email on file',
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
}
