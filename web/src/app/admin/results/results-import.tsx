'use client'

import { useActionState } from 'react'
import {
  importResults,
  previewResults,
  type PreviewRow,
  type ResultsActionState,
} from './actions'

const button =
  'rounded-md border border-fwm-navy/40 bg-fwm-navy/5 px-3 py-1.5 text-sm font-medium disabled:opacity-40'

export function ResultsImport({ raceId, official }: { raceId: string; official: boolean }) {
  const [preview, previewAction, previewing] = useActionState<
    ResultsActionState | null,
    FormData
  >(previewResults, null)
  const [result, importAction, importing] = useActionState<ResultsActionState | null, FormData>(
    importResults,
    null
  )

  const blockers = result?.blockers ?? preview?.blockers ?? []
  const canImport = preview?.ok && blockers.length === 0 && !result?.ok

  return (
    <div className="mt-2">
      <form action={previewAction} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="race_id" value={raceId} />
        <button type="submit" disabled={previewing || official} className={button}>
          {previewing ? 'Fetching…' : preview ? 'Preview again' : 'Preview'}
        </button>
        {official && (
          <span className="text-sm text-neutral-600">
            Official results are in; preliminary can no longer be imported.
          </span>
        )}
        {preview && !preview.ok && (
          <span className="text-sm text-fwm-burgundy">{preview.error}</span>
        )}
      </form>

      {preview?.ok && preview.summary && (
        <div className="mt-3 space-y-3 text-sm">
          <p className="text-neutral-700 dark:text-neutral-300">
            {preview.liveTimingName ?? 'Live-timing'}: {preview.summary.racers} racers,{' '}
            {preview.summary.finishers} finished, {preview.summary.open} Open Class
            {preview.summary.didNotStart ? `, ${preview.summary.didNotStart} DNS` : ''}
            {preview.summary.didNotFinish ? `, ${preview.summary.didNotFinish} DNF` : ''}
            {preview.summary.disqualified ? `, ${preview.summary.disqualified} DSQ` : ''}.
          </p>

          {blockers.length > 0 && (
            <div className="rounded-lg border border-fwm-burgundy/40 bg-fwm-burgundy/5 px-4 py-3">
              <p className="font-medium text-fwm-burgundy">This race cannot be imported yet</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {blockers.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </div>
          )}

          {preview.summary.unmatched.length > 0 && (
            <div className="rounded-r-lg border-l-[3px] border-fwm-amber bg-fwm-amber/10 px-4 py-3">
              <p className="font-medium text-fwm-amber-text">
                {preview.summary.unmatched.length} racers match nobody by USSA number
              </p>
              <p className="mt-1 text-neutral-700 dark:text-neutral-300">
                They are still scored and shown, with no member record attached:{' '}
                {preview.summary.unmatched.join('; ')}.
              </p>
            </div>
          )}

          <p className="text-neutral-600">
            Preliminary. Race points can differ from the official results by 0.01 —
            live-timing carries hundredths only, and the ski area&rsquo;s file is the
            official source. An Open Class election made after the start list closed
            is not in live-timing either.
          </p>

          <PreviewTable rows={preview.rows ?? []} />

          <form action={importAction} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="race_id" value={raceId} />
            <input type="hidden" name="hash" value={preview.hash ?? ''} />
            <button type="submit" disabled={!canImport || importing} className={button}>
              {importing ? 'Importing…' : 'Import preliminary results'}
            </button>
            {result?.ok && (
              <span className="text-fwm-teal-text">Imported {result.imported} results.</span>
            )}
            {result?.ok && result.standings && (
              <span
                className={
                  result.standings.includes('NOT') ? 'basis-full text-fwm-burgundy' : 'basis-full text-neutral-600'
                }
              >
                {result.standings}
              </span>
            )}
            {result && !result.ok && <span className="text-fwm-burgundy">{result.error}</span>}
          </form>
        </div>
      )}
    </div>
  )
}

export function PreviewTable({ rows }: { rows: PreviewRow[] }) {
  // Grouped as the results will read: by class, fastest first, non-finishers last.
  const groupOf = (r: PreviewRow) => (r.isOpenClass ? `${r.ageClass[0]}OP` : r.ageClass)
  const rankOf = (r: PreviewRow) => (r.isOpenClass ? r.openRank : r.classRank) ?? 9999
  const sorted = [...rows].sort(
    (a, b) =>
      groupOf(a).localeCompare(groupOf(b), undefined, { numeric: true }) ||
      rankOf(a) - rankOf(b)
  )

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-neutral-600">
          <tr className="border-b border-neutral-200 dark:border-neutral-800">
            <th className="py-1 pr-3 font-medium">Scored in</th>
            <th className="py-1 pr-3 font-medium">Racer</th>
            <th className="py-1 pr-3 font-medium">Total</th>
            <th className="py-1 pr-3 font-medium">Rank</th>
            <th className="py-1 pr-3 font-medium">Race pts</th>
            <th className="py-1 pr-3 font-medium">Class pts</th>
            <th className="py-1 font-medium" title="Open racers only: what they would have scored in their age class. Never counts.">
              In age class
            </th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => {
            const rank = r.isOpenClass ? r.openRank : r.classRank
            const pts = r.isOpenClass ? r.openRacePoints : r.racePoints
            const cpts = r.isOpenClass ? r.openClassPoints : r.classPoints
            return (
              <tr key={r.name} className="border-b border-neutral-100 dark:border-neutral-900">
                <td className="py-1 pr-3">{groupOf(r)}</td>
                <td className="py-1 pr-3">
                  {r.name}
                  {!r.matched && <span className="text-fwm-amber-text"> · no match</span>}
                </td>
                <td className="py-1 pr-3 tabular-nums">{r.total ?? r.status}</td>
                <td className="py-1 pr-3 tabular-nums">{rank ?? '–'}</td>
                <td className="py-1 pr-3 tabular-nums">{pts?.toFixed(2) ?? '–'}</td>
                <td className="py-1 pr-3 tabular-nums">{cpts ?? '–'}</td>
                <td className="py-1 tabular-nums text-neutral-600">
                  {r.isOpenClass && !r.ageClass.endsWith('OP')
                    ? `${r.ageClass}: ${r.classRank ?? '–'} · ${r.racePoints?.toFixed(2) ?? '–'}`
                    : ''}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
