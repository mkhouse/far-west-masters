import type { AppRole } from '@/lib/roles'

/**
 * What is on this page, grouped.
 *
 * A flat list of seven reached the point where finding anything meant reading all
 * of it. The groups are by subject — members, messaging, racing, accounts — because
 * that is how somebody arrives: they want to do a thing to a member, or to a
 * message, and the question is which screen that lives on.
 *
 * `built: false` items are listed inside their own group rather than in a separate
 * pile at the bottom. The point of naming them at all is to show the real shape of
 * each area, and an area is easier to understand when its gaps sit next to what
 * exists.
 */
export interface Item {
  title: string
  description: string
  /** Absent on anything not built yet. */
  href?: string
  /** Left out for processors: the page refuses them. cards.test.ts checks it does. */
  adminOnly?: true
  /** A short state label, shown to the right of the title. */
  chip?: string
}

export interface Group {
  title: string
  items: Item[]
}

/**
 * DESCRIPTIONS ARE ONE LINE EACH, deliberately.
 *
 * They used to be two or three sentences carrying the reasoning behind each screen
 * — why membership is a lookup, why season setup refuses to guess. That reasoning
 * is worth keeping, but not worth re-reading on every visit: after the first time,
 * it is a wall between an officer and the link they came for. It now lives in the
 * comments of the screens themselves and in RUNBOOK.md, where somebody who actually
 * wants it will be.
 *
 * What stays is enough to tell two neighbouring cards apart. That is the whole job
 * of this text, and it fits in a line.
 */
export const GROUPS: Group[] = [
  {
    title: 'Members',
    items: [
      {
        href: '/members',
        title: 'Members',
        description:
          'Look anyone up, and see everything the club has sent them.',
      },
      {
        href: '/admin/membership',
        title: 'Membership import',
        description:
          'Bring the season\u2019s membership across from AdminSkiRacing.',
      },
    ],
  },
  {
    title: 'Messaging',
    items: [
      {
        href: '/admin/templates',
        title: 'Message templates',
        description: 'Wording the club reuses, with the blanks filled in on send.',
      },
      {
        href: '/admin/groups',
        adminOnly: true,
        title: 'Messaging groups',
        description: 'Named audiences for the compose screen.',
      },
    ],
  },
  {
    title: 'Racing',
    items: [
      {
        href: '/admin/schedule',
        adminOnly: true,
        title: 'Race schedule',
        description:
          'Import the season\u2019s races. Nothing is written until you apply.',
      },
      {
        href: '/admin/entries',
        title: 'Race entries',
        description: 'Who entered, so a text can go to just them.',
      },
      {
        href: '/admin/season',
        adminOnly: true,
        title: 'Season setup',
        description: 'Scoring rules. Nothing scores until they are set.',
      },
      {
        href: '/admin/live-timing',
        title: 'Live-timing ids',
        description: 'Looked up from the date and venue. You confirm.',
      },
      {
        href: '/admin/results',
        title: 'Results',
        description: 'Preliminary from live-timing, official from ACE. Preview first; nothing is saved until you import.',
      },
      {
        href: '/admin/standings',
        title: 'Standings',
        description: 'Best-N totals, recalculated after every import. Provisional until ACE’s files are in.',
      },
    ],
  },
  {
    title: 'Accounts',
    items: [
      {
        href: '/account',
        title: 'Your account',
        description: 'The contact number templates hand to members.',
      },
      {
        href: '/admin/officers',
        adminOnly: true,
        title: 'Officer accounts',
        description: 'Who can use this app: invite, change a role, remove.',
      },
    ],
  },
]

/** The groups somebody in this role can open, without any left empty. */
export function cardsFor(role: AppRole): Group[] {
  return GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((i) => role === 'admin' || !i.adminOnly),
  })).filter((g) => g.items.length > 0)
}
