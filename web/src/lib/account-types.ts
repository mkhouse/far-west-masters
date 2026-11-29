/**
 * What each level of access can do, as shown on the officers page.
 *
 * `area` is the folder under app/admin that requires an admin. account-types.test.ts
 * fails when the two disagree, so this cannot quietly become untrue.
 */
export const ADMIN_ONLY = [
  { area: 'schedule', text: 'import the race schedule and choose the active season' },
  { area: 'season', text: 'change the season’s scoring rules' },
  { area: 'groups', text: 'create and change messaging groups' },
  { area: 'officers', text: 'decide who has access' },
]

export const ACCOUNT_TYPES: Array<{ name: string; intro?: string; can: string[] }> = [
  {
    name: 'Admin',
    intro: 'Everything a processor can, and:',
    can: ADMIN_ONLY.map((a) => a.text),
  },
  {
    name: 'Processor',
    can: [
      'send texts and see the send log',
      'look up members and edit USSA numbers',
      'decide opt-ins, which sends the intro text',
      'import membership, race entries and results',
      'recalculate standings and set live-timing ids',
      'edit message templates',
      'see the season’s scoring rules, without changing them',
    ],
  },
  {
    name: 'Signed in, no access',
    can: ['Nothing. Messages says “Not authorized”; other pages do not load.'],
  },
  {
    name: 'Public, no sign-in',
    can: ['Results, standings and the opt-in form for texts.'],
  },
]
