/**
 * Admin index.
 *
 * A directory rather than a dashboard. Its job is to make sure nothing that has
 * been built is reachable only by someone who happens to know the URL — which is
 * how the recipient groups screen sat unused for a week.
 *
 * Unbuilt areas are listed too, marked as such. An honest gap is more useful than
 * a page that quietly omits half the system, particularly for whoever inherits
 * this and is trying to work out what exists.
 */

import Link from 'next/link'
import { requireAppUser } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { countWaiting } from '@/lib/waiting'
import { cardsFor, type Item } from './cards'

/** Lifted out of the groups: the only entry that is a task rather than a place. */
const NEEDS_ACTION: Item = {
  href: '/admin/opt-ins',
  title: 'Opt-ins needing action',
  description:
    'Consented and waiting on the club \u2014 a submission to decide, an intro text to send, or a number that needs a phone call instead.',
}

export default async function AdminPage() {
  // Any signed-in officer. What is listed depends on the role; each page still checks.
  const appUser = await requireAppUser()
  const isAdmin = appUser.role === 'admin'

  // Who a processor asks for more. Names only where the grant is linked to a member.
  let adminNames: string[] = []
  if (!isAdmin) {
    const { data: admins } = await supabaseAdmin()
      .from('app_users')
      .select('user_id, people(first_name, last_name)')
      .eq('role', 'admin')

    // PostgREST returns a joined row as an array, so normalise to one record —
    // the same shape handling as in lib/audiences.ts.
    type Joined = { people: { first_name: string; last_name: string } | Array<{ first_name: string; last_name: string }> | null }

    adminNames = ((admins ?? []) as unknown as Joined[])
      .map(({ people }) => (Array.isArray(people) ? people[0] : people))
      .filter(Boolean)
      .map((p) => `${p!.first_name} ${p!.last_name}`)
  }

  // The count is the whole point of surfacing this here: a queue nobody is told
  // about is the same as no queue, and the people in it have already consented and
  // are waiting to hear from the club.
  //
  // Counts everyone waiting, matching the nav badge. Reading from countPending()
  // here while the nav read something broader would put two different numbers for
  // the same thing on screen at once.
  const waitingCount = await countWaiting()

  const cards = cardsFor(appUser.role)
  const groups =
    waitingCount > 0
      ? cards
      : cards.map((g) =>
          g.title === 'Members'
            ? {
                ...g,
                items: [
                  ...g.items,
                  {
                    ...NEEDS_ACTION,
                    // STATE THE STATE. Hiding the banner is only a signal to
                    // somebody who has seen the banner — a reader who has never had
                    // anything waiting cannot read its absence, and is left unsure
                    // whether this screen has work on it or they simply cannot see
                    // it. So the quiet card says so outright, in the chip and in the
                    // first words of the description, rather than relying on what is
                    // missing elsewhere.
                    chip: 'Nothing waiting',
                    description:
                      'Nothing needs action right now. Submissions, intro texts and rejected numbers appear here.',
                  },
                ],
              }
            : g
        )

  return (
    <main className="mx-auto max-w-2xl px-6 py-12">
      <h1 className="text-xl font-semibold">Admin</h1>
      <p className="mt-1 text-sm text-neutral-600">
        Signed in as {appUser.name ? `${appUser.name} · ` : ''}
        {appUser.email}
      </p>
      {!isAdmin && (
        <p className="mt-3 text-sm text-neutral-600">
          Your account is a processor. The schedule, season setup, messaging groups and
          officer accounts are for admins.
          {adminNames.length > 0
            ? ` Ask ${adminNames.length === 1 ? adminNames[0] : `${adminNames.slice(0, -1).join(', ')} or ${adminNames[adminNames.length - 1]}`} if you need them.`
            : ' Ask whoever set up your account if you need them.'}
        </p>
      )}

      {/* --- anything waiting, first and on its own ---
          Only rendered when somebody is actually waiting. A permanent entry here
          would be one more thing to scan past; an entry that appears only when it
          means something is one you read. */}
      {waitingCount > 0 && (
        <Link
          href={NEEDS_ACTION.href!}
          className="mt-8 block rounded-lg border border-fwm-navy/30 bg-fwm-navy/5 p-4 hover:border-fwm-navy/60"
        >
          <span className="flex items-baseline justify-between gap-3">
            <span className="font-medium text-fwm-navy">{NEEDS_ACTION.title}</span>
            <span className="shrink-0 rounded-full bg-fwm-navy px-2 py-0.5 text-sm font-medium text-white">
              {waitingCount} waiting
            </span>
          </span>
          <span className="mt-1 block text-sm text-neutral-600">
            {NEEDS_ACTION.description}
          </span>
        </Link>
      )}


      {/* When nobody is waiting there is no banner at all — an always-present
          "nothing to do here" line is one more thing to read past every visit.
          The entry is not hidden, though: it joins the Members group as an ordinary
          card, because this page exists so that nothing built is reachable only by
          somebody who happens to know the URL. Quiet, not gone. */}
      {groups.map((group) => (
        <section key={group.title} className="mt-8">
          <h2 className="text-sm font-medium tracking-wide text-neutral-600 uppercase">
            {group.title}
          </h2>

          {/* TWO UP FROM 640px, one on a phone. A single column of nine tall
              cards ran well past a phone screen, so the shape of the whole system
              — which is what this page is for — could not be seen at once. */}
          <ul className="mt-3 grid gap-2.5 sm:grid-cols-2">
            {group.items.map((item) =>
              item.href ? (
                <li key={item.title}>
                  <Link
                    href={item.href}
                    className="block h-full rounded-lg border border-neutral-200 bg-surface p-3 hover:border-neutral-400 dark:border-neutral-800 dark:hover:border-neutral-600"
                  >
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="font-medium">{item.title}</span>
                      {/* Sits where the navy count sits on the banner, so the two
                          states read as the same control in two conditions rather
                          than as two unrelated things. */}
                      {item.chip && (
                        <span className="shrink-0 rounded-full bg-fwm-teal/15 px-2 py-0.5 text-sm font-medium text-fwm-teal-text">
                          {item.chip}
                        </span>
                      )}
                    </span>
                    <span className="mt-1 hidden text-sm text-neutral-600 sm:block">
                      {item.description}
                    </span>
                  </Link>
                </li>
              ) : (
                // Dashed and muted, in place rather than in a pile at the bottom:
                // the gap belongs beside the thing it is a gap in.
                <li
                  key={item.title}
                  className="h-full rounded-lg border border-dashed border-neutral-300 p-3 dark:border-neutral-700"
                >
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="font-medium text-neutral-600">{item.title}</span>
                    <span className="shrink-0 text-sm text-neutral-500">
                      not built yet
                    </span>
                  </span>
                  <span className="mt-1 hidden text-sm text-neutral-600 sm:block">
                    {item.description}
                  </span>
                </li>
              )
            )}
          </ul>
        </section>
      ))}

      {/* LAST, AND QUIET ON PURPOSE. Not a feature — a way to look at a screen
          whose whole point is appearing only at the right moment, which makes
          it the one screen nobody can check before they need it. */}
      {isAdmin && (
        <section className="mt-12 border-t border-neutral-200 pt-6 dark:border-neutral-800">
          <h2 className="text-sm font-medium text-neutral-600">
            Previewing the Quick compose block
          </h2>
          <p className="mt-2 text-sm text-neutral-600">
            Quick compose appears on{' '}
            <Link href="/messages" className="underline">
              Messages
            </Link>{' '}
            only from the Monday of a race week, and disappears once the weekend is
            over. To see it on any other day, add a date:
          </p>
          <p className="mt-2 text-sm">
            <code className="rounded bg-neutral-100 px-1.5 py-0.5 dark:bg-neutral-900">
              /messages?preview=YYYY-MM-DD
            </code>
          </p>
          <ul className="mt-2 space-y-1 text-sm text-neutral-600">
            <li>
              <Link href="/messages?preview=2026-11-30" className="text-fwm-navy underline">
                preview=2026-11-30
              </Link>{' '}
              &mdash; the Monday before Mammoth, the first day it shows
            </li>
            <li>
              <Link href="/messages?preview=2026-12-05" className="text-fwm-navy underline">
                preview=2026-12-05
              </Link>{' '}
              &mdash; race day itself, when it reads &ldquo;Racing today&rdquo;
            </li>
            <li>
              <Link href="/messages?preview=2026-11-29" className="text-fwm-navy underline">
                preview=2026-11-29
              </Link>{' '}
              &mdash; the day before that, when nothing should appear
            </li>
          </ul>
          {/* The hazard, said where the links are rather than only on the page
              they lead to: the audience a preview builds is a real one. */}
          <p className="mt-3 text-sm text-neutral-600">
            It moves the clock for that block only, and is marked on screen while it
            is in effect. <strong>The buttons still text real people</strong> — the
            audience a preview builds is a genuine one, so a message composed from a
            March preview would reach the people entered in those races. A date that
            is not a real <code>YYYY-MM-DD</code> is ignored.
          </p>
        </section>
      )}
    </main>
  )
}
