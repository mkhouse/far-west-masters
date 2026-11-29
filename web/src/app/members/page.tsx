/**
 * Members directory.
 *
 * The gap this fills: until now there was no way to look a member up at all. "Is
 * Jane in the system, and why isn't she getting texts?" needed SQL — which meant it
 * needed one specific person, which is the dependency this project exists to remove.
 *
 * Read-only for now. Editing arrives with the opt-in review queue (#21), because
 * that screen already writes to `people` and the question of what may be changed,
 * by whom, and with what audit trail should be answered once rather than twice.
 */

import Link from 'next/link'
import { requireAppUser } from '@/lib/auth'
import { loadDirectory } from '@/lib/directory'
import { entrantsOf, pacificDate, weekendTitle } from '@/lib/race-weekends'
import { MembershipBanner } from '../membership-banner'
import {
  CONSENT_STATE_LABEL,
  MESSAGEABLE,
  consentState,
  type ConsentState,
} from '@/lib/members'
import { formatPhone, formatUsDate } from '@/lib/format'
import {
  MEMBERSHIP,
  applyFilter,
  describeFilter,
  filterFromParams,
  filterToParams,
} from '@/lib/member-filters'
import { CopyButton } from './copy-button'
import { UsssaField } from './usssa-field'
import { CopyEmailsButton } from './copy-emails'

/**
 * Filters offered above the list, ordered so the two that can be messaged come
 * first. Labels come from CONSENT_STATE_LABEL rather than being written again here,
 * so the directory, the compose audiences and the action buttons cannot drift into
 * describing the same set three different ways.
 */
const FILTER_ORDER: ConsentState[] = [
  'eligible',
  'awaiting_intro',
  'not_opted_in',
  'opted_out',
  'suppressed',
  'no_phone',
]

/**
 * Build a /members URL, dropping empty parameters.
 *
 * Filters combine rather than replace, so every chip has to carry the others'
 * current values — doing that inline produced a thicket of nested template
 * strings that was easy to get subtly wrong.
 */
function qs(params: Record<string, string>): string {
  const search = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v)
  ).toString()
  return search ? `/members?${search}` : '/members'
}

/** One chip style, so an active filter looks the same wherever it appears. */
function chipClass(active: boolean): string {
  return `rounded-full border px-3 py-1 text-sm ${
    active
      ? 'border-fwm-navy bg-fwm-navy/10 font-medium text-fwm-navy'
      : 'border-neutral-300 text-neutral-600 hover:border-neutral-400 dark:border-neutral-700 dark:text-neutral-400'
  }`
}

/** Colour only the two states that need acting on; the rest stay quiet. */
function stateClass(state: ConsentState): string {
  if (state === 'eligible') return 'text-fwm-navy'
  if (state === 'opted_out' || state === 'suppressed') return 'text-fwm-burgundy'
  return 'text-neutral-600'
}

export default async function MembersPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string
    filter?: string
    missing?: string
    membership?: string
    weekend?: string
    sort?: string
  }>
}) {
  await requireAppUser()
  const params = await searchParams

  // One filter object, shared with the send path. The directory and the audience
  // it produces are computed by the same code — if they diverged, a message would
  // go somewhere other than the list it was chosen from.
  const currentFilter = filterFromParams(params)
  const { query, texting: activeState, missingUsssa, weekend: activeWeekend } = currentFilter
  const activeMembership = currentFilter.membership
  // Order only. It never decides who is listed or who a message reaches.
  const newestFirst = params.sort === 'opted-in'

  // Everyone, then filtered in memory. At ~300 members that is one small query and
  // no pagination to get wrong; if this club ever reaches thousands, the search
  // moves into the database and this comment becomes the reason why.
  const { people: everyone, weekends, freshness } = await loadDirectory()

  const matches = applyFilter(everyone, currentFilter)
  if (newestFirst) {
    matches.sort((a, b) => (b.opt_in_at ?? '').localeCompare(a.opt_in_at ?? ''))
  }

  // A chip changes its own value and keeps the rest.
  const current = {
    ...filterToParams(currentFilter),
    sort: newestFirst ? 'opted-in' : '',
  }
  const link = (change: Record<string, string>) => qs({ ...current, ...change })

  const missingUsssaCount = everyone.filter((p) => !p.usssa).length

  const membershipCounts = Object.fromEntries(
    Object.entries(MEMBERSHIP).map(([key, m]) => [
      key,
      everyone.filter(m.matches).length,
    ])
  )

  // Counts for the filter chips, computed over everyone rather than the current
  // result — a filter that says "0" only because of the search term would be
  // misleading.
  const counts = new Map<ConsentState, number>()
  for (const p of everyone) {
    const s = consentState(p)
    counts.set(s, (counts.get(s) ?? 0) + 1)
  }

  return (
    <main className="mx-auto w-full max-w-6xl px-6 py-12">
      <MembershipBanner freshness={freshness} />

      <h1 className="text-xl font-semibold">Members</h1>
      <p className="mt-1 text-sm text-neutral-600">
        {everyone.length} people. Search by name, phone or email.
      </p>

      {/* One panel, same pattern as the send log: heading, controls and rows inside
          a single surface rather than a stack of separate cards. */}
      <section className="mt-8 overflow-hidden rounded-lg border border-neutral-200 bg-surface dark:border-neutral-800">
      <div className="border-b border-neutral-200 px-5 py-4 dark:border-neutral-800">

      {/* A plain form: search lives in the URL, so a result is a shareable link and
          the back button behaves. No client-side JavaScript involved. */}
      <form className="flex gap-2">
        {Object.entries(current).map(
          ([name, value]) =>
            name !== 'q' &&
            value && <input key={name} type="hidden" name={name} value={value} />
        )}
        <input
          name="q"
          defaultValue={query}
          placeholder="Name, phone or email"
          className="min-w-0 flex-1 rounded-md border border-neutral-300 bg-transparent px-3 py-2 text-sm dark:border-neutral-700"
        />
        <button
          type="submit"
          className="rounded-md border border-neutral-300 px-4 py-2 text-sm dark:border-neutral-700"
        >
          Search
        </button>
        {query && (
          <Link
            href={link({ q: '' })}
            className="self-center px-2 text-sm text-neutral-600 underline"
          >
            Clear
          </Link>
        )}
      </form>

      {/* Two rows, because these are two different questions. Texting state is
          about consent; the second row is about data the club needs for other
          reasons. They combine — "opted in for texts, and cannot race" is a real
          and useful thing to ask for. */}
      <p className="mt-4 text-sm font-medium text-neutral-600">Membership</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {Object.entries(MEMBERSHIP).map(([key, m]) => {
          const active = activeMembership === key
          return (
            <Link
              key={key}
              // Clicking the active chip deselects it and falls back to everyone,
              // like the other two rows. Every chip on this screen behaves the same
              // way, so nobody has to remember which ones toggle.
              href={link({ membership: active ? 'all' : key })}
              title={active ? 'Clear this filter' : undefined}
              className={chipClass(active)}
            >
              {m.label}{' '}
              <span className="opacity-60">{membershipCounts[key]}</span>
            </Link>
          )
        })}
        <Link
          href={link({ membership: 'all' })}
          className={chipClass(activeMembership === 'all')}
        >
          Everyone <span className="opacity-60">{everyone.length}</span>
        </Link>
      </div>

      {/* Only weekends with entries, from two weeks before until the Tuesday after —
          see offeredWeekends. Choosing one switches to Everyone, because people who
          are not members race too and would silently be missing from the list. */}
      {weekends.length > 0 && (
        <>
          <p className="mt-4 text-sm font-medium text-neutral-600">Racing</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {weekends.map((w) => {
              const active = w.firstDate === activeWeekend
              return (
                <Link
                  key={w.firstDate}
                  href={link(
                    active ? { weekend: '' } : { weekend: w.firstDate, membership: 'all' }
                  )}
                  title={active ? 'Clear this filter' : undefined}
                  className={chipClass(active)}
                >
                  {weekendTitle(w)}{' '}
                  <span className="opacity-60">{entrantsOf(w.days.flatMap((d) => d.races))}</span>
                </Link>
              )
            })}
          </div>
        </>
      )}
      {activeWeekend && !weekends.some((w) => w.firstDate === activeWeekend) && (
        <p className="mt-4 text-sm text-neutral-600">
          That race weekend is not listed now, so it matches nobody.{' '}
          <Link href={link({ weekend: '' })} className="text-fwm-navy underline">
            Clear it
          </Link>
        </p>
      )}

      <p className="mt-4 text-sm font-medium text-neutral-600">Texting</p>
      {/* No "everyone" chip here: each chip toggles, so no filter selected already
          means all of them. The Membership row above owns the "show me everyone"
          idea, and having it in two places invited the question of which won. */}
      <div className="mt-2 flex flex-wrap gap-2">
        {FILTER_ORDER.filter((s) => {
          // Hide states nobody is in. "Opted out 0" and "Suppressed 0" are noise
          // until somebody actually texts STOP, and they appear on their own the
          // moment that happens. The active filter always shows, so following a
          // link to an empty state does not lose its own chip.
          if (s === activeState) return true
          return (counts.get(s) ?? 0) > 0
        }).map((s) => {
          const active = s === activeState
          return (
            <Link
              key={s}
              // Clicking the active chip clears it. The whole chip is the control —
              // a small × inside a chip is a target you have to aim at, and these
              // get used on a phone.
              href={link({ filter: active ? '' : s })}
              title={active ? 'Clear this filter' : undefined}
              className={chipClass(active)}
            >
              {CONSENT_STATE_LABEL[s]}{' '}
              <span className="opacity-60">{counts.get(s) ?? 0}</span>
            </Link>
          )
        })}
      </div>

      <p className="mt-4 text-sm font-medium text-neutral-600">Racing eligibility</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {/* A member without a USSA number cannot race, so this is an action list
            rather than a curiosity. Clicking it again clears it. */}
        <Link
          href={link({ missing: missingUsssa ? '' : 'usssa' })}
          title={missingUsssa ? 'Clear this filter' : undefined}
          className={chipClass(missingUsssa)}
        >
          Missing USSA number{' '}
          <span className="opacity-60">{missingUsssaCount}</span>
        </Link>
      </div>

      {/* The send action. The list on screen decides who is considered, and consent
          decides who is reached — both worked out again on the server when it sends.
          So the button counts only people who can be texted, and there is no button
          when that is nobody. */}
      {(() => {
        const reachable = matches.filter((p) => consentState(p) === 'eligible').length
        const narrowed =
          activeMembership !== 'all' || missingUsssa || query.length > 0 || !!activeWeekend

        // The whole of one texting state keeps its own audience: the intro text is
        // the one send that reaches people who have not finished opting in.
        const whole = !narrowed && activeState ? MESSAGEABLE[activeState] : undefined
        if (matches.length === 0 || (!whole && reachable === 0)) return null

        const href = whole
          ? `/messages/compose?audience=${whole.audience}`
          : `/messages/compose?${new URLSearchParams({
              audience: 'filtered',
              ...Object.fromEntries(
                Object.entries(filterToParams(currentFilter)).filter(([, v]) => v)
              ),
            })}`
        const unreachable = matches.length - reachable

        return (
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-fwm-navy/30 bg-fwm-navy/5 px-4 py-3">
            <Link
              href={href}
              className="rounded-md bg-fwm-navy px-4 py-2 text-sm font-medium text-background"
            >
              {whole
                ? whole.action
                : unreachable
                  ? `Text ${reachable} of these ${matches.length}`
                  : `Text ${matches.length === 1 ? 'this 1' : `these ${matches.length}`}`}
            </Link>
            <span className="text-sm text-neutral-600 dark:text-neutral-400">
              {whole
                ? `Goes to everyone in this state at the moment you send, which is ${matches.length} right now.`
                : `${describeFilter(currentFilter)}. ${
                    unreachable
                      ? `${unreachable} cannot be texted; the list says why. `
                      : ''
                  }Recounted when you send.`}
            </span>
          </div>
        )
      })()}

      </div>

      {matches.length === 0 ? (
        <p className="px-5 py-10 text-center text-sm text-neutral-600">
          Nobody matches {query ? `“${query}”` : 'that filter'}.
        </p>
      ) : (
        <>
          {/* Above the list, not below it: the count is context for what you are
              about to read, and at the bottom of three hundred rows nobody sees it. */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 px-5 py-2 dark:border-neutral-800">
            <p className="text-sm text-neutral-600">
              Showing <span className="font-medium">{matches.length}</span> of{' '}
              {everyone.length}
            </p>
            {/* Acts on the list as filtered, which is the point — the filters are
                how you build the list you want to email. */}
            <p className="text-sm text-neutral-600">
              Sort:{' '}
              {newestFirst ? (
                <Link href={link({ sort: '' })} className="text-fwm-navy underline">
                  Name
                </Link>
              ) : (
                <span className="font-medium">Name</span>
              )}
              {' · '}
              {newestFirst ? (
                <span className="font-medium">Newest opt-in</span>
              ) : (
                <Link href={link({ sort: 'opted-in' })} className="text-fwm-navy underline">
                  Newest opt-in
                </Link>
              )}
            </p>
            <CopyEmailsButton
              emails={matches.map((p) => p.email ?? '').filter(Boolean)}
            />
          </div>

          {/* --- table, where there is room for every column --- */}
          {/* Scrolls sideways rather than cutting a button off, for the moment when a
              USSA number is being edited and its row is wider than usual. */}
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-neutral-200 bg-neutral-50 text-neutral-600 dark:border-neutral-800 dark:bg-neutral-900/50">
                <tr>
                  {/* Row numbers, so a list can be counted and referred to out loud
                      — "the fourth one down" is how people actually talk about it. */}
                  <th className="w-12 py-2.5 pr-2 pl-4 text-right font-medium">#</th>
                  <th className="px-2 py-2.5 font-medium">Name</th>
                  {/* Phone and email are one idea — how to reach them — so they share
                      a column rather than two half-empty ones. */}
                  <th className="px-2 py-2.5 font-medium">Contact</th>
                  <th className="px-2 py-2.5 font-medium">USSA</th>
                  <th className="px-2 py-2.5 font-medium">Member status</th>
                  <th className="px-2 py-2.5 font-medium">Texting</th>
                  <th className="px-2 py-2.5 font-medium">Opted in</th>
                  <th className="py-2.5 pr-4 pl-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {matches.map((p, i) => {
                  const state = consentState(p)
                  return (
                    <tr key={p.id} className="hover:bg-neutral-50 dark:hover:bg-neutral-900/40">
                      <td className="py-3 pr-2 pl-4 text-right tabular-nums text-neutral-400">
                        {i + 1}
                      </td>
                      <td className="px-2 py-3 font-medium">
                        {p.first_name} {p.last_name}
                      </td>
                      <td className="px-2 py-3">
                        <span className="block whitespace-nowrap">
                          {formatPhone(p.phone)}
                          {p.phone && <CopyButton value={p.phone} label="phone number" />}
                        </span>
                        {p.email && (
                          <span className="flex max-w-52 items-center text-sm text-neutral-600 xl:max-w-xs">
                            <span className="truncate" title={p.email}>{p.email}</span>
                            <CopyButton value={p.email} label="email address" />
                          </span>
                        )}
                      </td>
                      {/* Editable in place: a member without this number cannot
                          race, and the fix should be possible where the gap is
                          noticed rather than on another screen. */}
                      <td className="whitespace-nowrap px-2 py-3">
                        <UsssaField personId={p.id} value={p.usssa} />
                      </td>
                      <td className="px-2 py-3 text-neutral-600">
                        {p.status.replace(/_/g, ' ')}
                      </td>
                      <td className={`px-2 py-3 ${stateClass(state)}`}>
                        {CONSENT_STATE_LABEL[state]}
                      </td>
                      <td className="whitespace-nowrap px-2 py-3 tabular-nums text-neutral-600">
                        {p.opt_in_at ? formatUsDate(pacificDate(new Date(p.opt_in_at))) : '—'}
                      </td>
                      <td className="space-x-2 whitespace-nowrap py-3 pr-4 pl-2 text-right">
                        {state === 'eligible' && (
                          <Link
                            href={`/messages/compose?audience=people&people=${p.id}`}
                            aria-label={`Text ${p.first_name} ${p.last_name}`}
                            className="whitespace-nowrap rounded-md bg-fwm-navy px-3 py-1.5 text-sm font-medium text-background"
                          >
                            Text
                          </Link>
                        )}
                        <Link
                          href={`/members/${p.id}`}
                          className="whitespace-nowrap rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:border-fwm-navy dark:border-neutral-700"
                        >
                          View details
                        </Link>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* --- stacked, on anything narrower --- */}
          <ul className="divide-y divide-neutral-200 lg:hidden dark:divide-neutral-800">
            {matches.map((p, i) => {
              const state = consentState(p)
              return (
                <li key={p.id} className="flex items-center gap-3 pr-5">
                  <Link href={`/members/${p.id}`} className="block min-w-0 flex-1 py-3 pl-5">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="truncate font-medium">
                        <span className="mr-2 tabular-nums font-normal text-neutral-400">
                          {i + 1}
                        </span>
                        {p.first_name} {p.last_name}
                      </span>
                      <span className={`shrink-0 text-sm ${stateClass(state)}`}>
                        {CONSENT_STATE_LABEL[state]}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-sm text-neutral-600">
                      {formatPhone(p.phone)}
                      {p.email && ` · ${p.email}`}
                    </p>
                    <p className="mt-0.5 text-sm text-neutral-600">
                      {p.usssa ? `USSA ${p.usssa}` : 'USSA number missing'}
                      {p.opt_in_at &&
                        ` · opted in ${formatUsDate(pacificDate(new Date(p.opt_in_at)))}`}
                    </p>
                  </Link>
                  {state === 'eligible' && (
                    <Link
                      href={`/messages/compose?audience=people&people=${p.id}`}
                      aria-label={`Text ${p.first_name} ${p.last_name}`}
                      className="shrink-0 rounded-md bg-fwm-navy px-3 py-2 text-sm font-medium text-background"
                    >
                      Text
                    </Link>
                  )}
                </li>
              )
            })}
          </ul>
        </>
      )}

      </section>
    </main>
  )
}
