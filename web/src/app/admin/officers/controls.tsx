'use client'

/** The forms on the officers page. Every one is checked again on the server. */

import { useActionState, useState } from 'react'
import { SubmitButton } from '../../submit-button'
import type { ActionState } from './actions'

type Action = (state: ActionState, form: FormData) => Promise<ActionState>

function Message({ state }: { state: ActionState }) {
  if (!state) return null
  return (
    <p
      role={state.ok ? 'status' : 'alert'}
      className={`mt-2 text-sm ${state.ok ? 'text-fwm-teal-text' : 'text-fwm-burgundy'}`}
    >
      {state.message}
    </p>
  )
}

/** A button that asks first, saying exactly what will happen. */
export function ConfirmButton({
  action,
  fields,
  label,
  question,
  confirm,
  pending,
  danger = false,
}: {
  action: Action
  fields: Record<string, string>
  label: string
  question: string
  confirm: string
  pending: string
  danger?: boolean
}) {
  const [asking, setAsking] = useState(false)
  const [state, submit] = useActionState(async (prev: ActionState, form: FormData) => {
    const result = await action(prev, form)
    setAsking(false)
    return result
  }, null)

  return (
    <div className={asking ? 'basis-full' : ''}>
      {asking ? (
        <form
          action={submit}
          className={`rounded-md border p-3 ${
            danger
              ? 'border-fwm-burgundy/40 bg-fwm-burgundy/5'
              : 'border-neutral-300 dark:border-neutral-700'
          }`}
        >
          {Object.entries(fields).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <p className="text-sm">{question}</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <SubmitButton
              pending={pending}
              className={`rounded-md px-4 py-2 text-sm font-medium text-background ${
                danger ? 'bg-fwm-burgundy' : 'bg-fwm-navy'
              }`}
            >
              {confirm}
            </SubmitButton>
            <button
              type="button"
              onClick={() => setAsking(false)}
              className="text-sm text-neutral-600 underline"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setAsking(true)}
          className={`rounded-md border px-3 py-1.5 text-sm ${
            danger
              ? 'border-fwm-burgundy/40 text-fwm-burgundy hover:border-fwm-burgundy'
              : 'border-neutral-300 hover:border-fwm-navy dark:border-neutral-700'
          }`}
        >
          {label}
        </button>
      )}
      <Message state={state} />
    </div>
  )
}

const FIELD =
  'mt-1 w-full rounded-md border border-neutral-300 bg-transparent px-3 py-2 text-sm dark:border-neutral-700'

export function InviteForm({ action }: { action: Action }) {
  const [state, submit] = useActionState(action, null)

  return (
    <form action={submit} className="space-y-4">
      <label className="block">
        <span className="text-sm font-medium">Email they will sign in with</span>
        <input name="email" type="email" required autoComplete="off" className={FIELD} />
      </label>
      <label className="block">
        <span className="text-sm font-medium">Role</span>
        <select name="role" defaultValue="processor" className={FIELD}>
          <option value="processor">Processor</option>
          <option value="race_day">Race day messaging</option>
          <option value="admin">Admin</option>
        </select>
        <span className="mt-1 block text-sm text-neutral-600">
          What each can do is under Account types, below.
        </span>
      </label>
      <label className="block">
        <span className="text-sm font-medium">Why they need access</span>
        <input name="reason" required maxLength={500} className={FIELD} />
      </label>
      <SubmitButton
        pending="Inviting…"
        className="rounded-md bg-fwm-navy px-4 py-2 text-sm font-medium text-background"
      >
        Invite
      </SubmitButton>
      <Message state={state} />
    </form>
  )
}
