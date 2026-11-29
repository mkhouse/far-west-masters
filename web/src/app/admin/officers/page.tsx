/**
 * Who has access to this app. Admins only.
 *
 * The rules are in the database, not here: see migration 0038 and lib/officers.ts. What
 * this page leaves out — no buttons against your own name, or the last admin's — is a
 * courtesy, not the control.
 */

import Link from 'next/link'
import { requireAppUser } from '@/lib/auth'
import { ACCOUNT_TYPES } from '@/lib/account-types'
import { formatDay } from '@/lib/format'
import { OFFICER_ORIGIN } from '@/lib/hosts'
import { INVITE_DAYS, inviteAge, inviteExpired } from '@/lib/invitations'
import { loadInvitees, loadOfficers, type ChangeRow } from '@/lib/officers'
import { pacificDate } from '@/lib/race-weekends'
import { ROLES, ROLE_LABEL, type AppRole } from '@/lib/roles'
import { changeRole, inviteOfficer, removeOfficer, revokeInvite } from './actions'
import { SubmitButton } from '../../submit-button'
import { viewAs } from '../../view-as-actions'
import { ConfirmButton, InviteForm } from './controls'

const day = (iso: string) => formatDay(pacificDate(new Date(iso)))

/** What to ask before making somebody this. */
const MAKE: Record<AppRole, (who: string) => string> = {
  admin: (who) =>
    `Make ${who} an admin? They will be able to invite and remove people, including you.`,
  processor: (who) =>
    `Make ${who} a processor? They can send texts, see members and import results, but not manage access, the schedule, season setup or groups.`,
  race_day: (who) =>
    `Limit ${who} to race day messaging? They will have one page, to text the racers on race days, and nothing else.`,
}

const named = (role: AppRole | null) => (role ? ROLE_LABEL[role].toLowerCase() : 'no role')

function describeChange(c: ChangeRow): string {
  switch (c.action) {
    case 'invited':
      return `invited ${c.subject_label} as ${named(c.new_role)}`
    case 'invite_revoked':
      return `revoked the invitation to ${c.subject_label}`
    case 'granted':
      return `gave ${c.subject_label} access as ${named(c.new_role)}`
    case 'role_changed':
      return `changed ${c.subject_label} from ${named(c.old_role)} to ${named(c.new_role)}`
    case 'removed':
      return `removed access from ${c.subject_label}, who was ${named(c.old_role)}`
  }
}

export default async function OfficersPage() {
  const me = await requireAppUser('admin')
  const { officers, invites, changes } = await loadOfficers()
  const people = await loadInvitees(officers, invites)
  const admins = officers.filter((o) => o.role === 'admin').length

  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <p className="text-sm">
        <Link href="/admin" className="text-neutral-600 underline">
          &larr; Admin
        </Link>
      </p>
      <h1 className="mt-4 text-xl font-semibold">Officer accounts</h1>
      <p className="mt-1 text-sm text-neutral-600">
        Who can use this app. A change takes effect the next time they load a page.
      </p>

      <section className="mt-8">
        <h2 className="font-medium">
          {officers.length} {officers.length === 1 ? 'person has' : 'people have'} access
        </h2>
        <ul className="mt-3 space-y-3">
          {officers.map((o) => {
            const name = [o.first_name, o.last_name].filter(Boolean).join(' ')
            const label = name || o.email
            const self = o.user_id === me.userId
            const lastAdmin = o.role === 'admin' && admins === 1
            return (
              <li
                key={o.user_id}
                className="rounded-lg border border-neutral-200 bg-surface p-4 dark:border-neutral-800"
              >
                <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-medium">
                    {label}
                    {self && <span className="font-normal text-neutral-600"> (you)</span>}
                  </span>
                  <span className="text-sm text-fwm-navy">
                    {ROLE_LABEL[o.role]}
                  </span>
                </p>
                <p className="mt-0.5 text-sm break-words text-neutral-600">
                  {name && `${o.email} · `}
                  {o.last_sign_in_at
                    ? `last signed in ${day(o.last_sign_in_at)}`
                    : 'has never signed in'}
                </p>
                <p className="mt-0.5 text-sm text-neutral-600">
                  {o.person_id ? (
                    <>
                      Linked to{' '}
                      <Link href={`/members/${o.person_id}`} className="text-fwm-navy underline">
                        their member record
                      </Link>
                    </>
                  ) : (
                    'Not linked to a member record, so messages they send show their email.'
                  )}
                </p>

                {o.locked ? (
                  <p className="mt-3 text-sm text-neutral-600">
                    Locked as {named(o.role)}. Nobody can change or remove this account here.
                  </p>
                ) : self ? (
                  <p className="mt-3 text-sm text-neutral-600">
                    Another admin has to change your role or remove you.
                  </p>
                ) : lastAdmin ? (
                  <p className="mt-3 text-sm text-neutral-600">
                    The last admin cannot be changed or removed.
                  </p>
                ) : (
                  <div className="mt-3 flex flex-wrap items-start gap-2">
                    {ROLES.filter((role) => role !== o.role).map((role) => (
                      <ConfirmButton
                        key={role}
                        action={changeRole}
                        fields={{ user_id: o.user_id, role }}
                        label={role === 'race_day' ? 'Limit to race day' : `Make ${named(role)}`}
                        question={MAKE[role](label)}
                        confirm={role === 'race_day' ? 'Yes, limit them' : `Yes, make ${named(role)}`}
                        pending="Changing…"
                      />
                    ))}
                    <ConfirmButton
                      danger
                      action={removeOfficer}
                      fields={{ user_id: o.user_id }}
                      label="Remove access"
                      question={`Remove access from ${label}? They are locked out from their next page. Messages they sent stay in the log under their name.`}
                      confirm="Yes, remove access"
                      pending="Removing…"
                    />
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </section>

      {invites.length > 0 && (
        <section className="mt-10">
          <h2 className="font-medium">
            {invites.length} unclaimed {invites.length === 1 ? 'invitation' : 'invitations'}
          </h2>
          <ul className="mt-3 space-y-3">
            {invites.map((i) => {
              const expired = inviteExpired(i.created_at)
              return (
                <li
                  key={i.email}
                  className="rounded-r-lg border-l-[3px] border-fwm-amber bg-fwm-amber/10 p-4"
                >
                  <p className="font-medium break-words text-fwm-amber-text">
                    {i.email} · {ROLE_LABEL[i.role]}
                  </p>
                  <p className="mt-0.5 text-sm">
                    Invited {inviteAge(i.created_at)} ({day(i.created_at)}).{' '}
                    {expired
                      ? 'Expired: invite them again if they still need access.'
                      : `Works for ${INVITE_DAYS} days.`}
                  </p>
                  {i.note && <p className="mt-0.5 text-sm">{i.note}</p>}
                  <div className="mt-3 flex flex-wrap">
                    <ConfirmButton
                      danger
                      action={revokeInvite}
                      fields={{ email: i.email }}
                      label="Revoke"
                      question={`Revoke the invitation to ${i.email}?`}
                      confirm="Yes, revoke"
                      pending="Revoking…"
                    />
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      <section className="mt-10 rounded-lg border border-neutral-200 bg-surface p-5 dark:border-neutral-800">
        <h2 className="mb-4 font-medium">Invite someone</h2>
        <InviteForm action={inviteOfficer} people={people} />
        <p className="mt-4 text-sm text-neutral-600">
          The app does not email them. Tell them to sign in within {INVITE_DAYS} days, with
          exactly that address, at <span className="break-words">{OFFICER_ORIGIN}/sign-in</span>
        </p>
      </section>

      <section className="mt-10">
        <h2 className="font-medium">Account types</h2>
        <p className="mt-1 text-sm text-neutral-600">
          &ldquo;View as&rdquo; shows you the app as that account sees it, for up to an hour.
          Texts are not sent; anything else you change is real. To see it signed out, use a
          private window.
        </p>
        <dl className="mt-3 divide-y divide-neutral-200 rounded-lg border border-neutral-200 bg-surface dark:divide-neutral-800 dark:border-neutral-800">
          {ACCOUNT_TYPES.map((t) => (
            <div key={t.name} className="p-4">
              <dt className="font-medium">{t.name}</dt>
              <dd className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
                {t.intro && <p>{t.intro}</p>}
                {t.can.length === 1 ? (
                  t.can[0]
                ) : (
                  <ul className="list-disc space-y-0.5 pl-5">
                    {t.can.map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                )}
                {t.viewAs && (
                  <form action={viewAs} className="mt-3">
                    <input type="hidden" name="role" value={t.viewAs} />
                    <SubmitButton
                      pending="Switching…"
                      className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:border-fwm-navy dark:border-neutral-700"
                    >
                      View as {ROLE_LABEL[t.viewAs].toLowerCase()}
                    </SubmitButton>
                  </form>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {changes.length > 0 && (
        <section className="mt-10">
          <h2 className="font-medium">Recent changes</h2>
          <ul className="mt-3 divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
            {changes.map((c) => (
              <li key={c.id} className="py-2 break-words">
                <span className="text-neutral-600">{day(c.at)}</span> · {c.actor_label}{' '}
                {describeChange(c)}
                {c.reason && <span className="text-neutral-600">. {c.reason}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  )
}
