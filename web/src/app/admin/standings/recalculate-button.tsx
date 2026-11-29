'use client'

import { useActionState } from 'react'
import { recalculate } from './actions'
import type { RecalcResult } from '@/lib/standings'

export function RecalculateButton({ seasonId }: { seasonId: string }) {
  const [result, action, pending] = useActionState<RecalcResult | null, FormData>(recalculate, null)
  return (
    <form action={action} className="mt-4 flex flex-wrap items-center gap-2 text-sm">
      <input type="hidden" name="season_id" value={seasonId} />
      <button
        type="submit"
        disabled={pending}
        className="rounded-md border border-fwm-navy/40 bg-fwm-navy/5 px-3 py-1.5 font-medium disabled:opacity-40"
      >
        {pending ? 'Recalculating…' : 'Recalculate standings'}
      </button>
      {result?.ok && (
        <span className="text-fwm-teal-text">
          Recalculated: {result.standings} rows
          {result.provisional ? `, ${result.provisional} provisional` : ''}.
        </span>
      )}
      {result && !result.ok && (
        <span className="basis-full text-fwm-burgundy">
          {result.error} {result.problems?.join(' ')}
        </span>
      )}
    </form>
  )
}
