'use client'

import { useActionState, useState } from 'react'
import {
  findOfficialFiles,
  importOfficial,
  previewOfficial,
  type FindFilesState,
  type OfficialState,
} from './official-actions'
import { PreviewTable } from './results-import'

const button =
  'rounded-md border border-fwm-navy/40 bg-fwm-navy/5 px-3 py-1.5 text-sm font-medium disabled:opacity-40'

const OUTCOME: Record<string, string> = {
  removed: 'Started, then missing from the official file',
  added: 'In the official file, not in preliminary',
  class_changed: 'Class changed',
  time_changed: 'Time corrected',
  status_changed: 'Finish status changed (DSQ / DNF)',
}

export function OfficialImport({ raceId }: { raceId: string }) {
  const [found, findAction, finding] = useActionState<FindFilesState | null, FormData>(
    findOfficialFiles,
    null
  )
  const [preview, previewAction, previewing] = useActionState<OfficialState | null, FormData>(
    previewOfficial,
    null
  )
  const [result, importAction, importing] = useActionState<OfficialState | null, FormData>(
    importOfficial,
    null
  )
  const [picked, setPicked] = useState<string>('')

  const blockers = result?.blockers ?? preview?.blockers ?? []
  const canImport = preview?.ok && blockers.length === 0 && !result?.ok

  return (
    <div className="mt-1 text-sm">
      <form action={findAction} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="race_id" value={raceId} />
        <button type="submit" disabled={finding} className={button}>
          {finding ? 'Looking…' : found ? 'Look again' : 'Find the ACE file'}
        </button>
        {found && !found.ok && <span className="text-neutral-600">{found.error}</span>}
      </form>

      {found?.ok && found.files && (
        <form action={previewAction} className="mt-2 space-y-1">
          <input type="hidden" name="race_id" value={raceId} />
          <p className="text-neutral-600">
            ACE&rsquo;s files for this date. Pick the one that is this race &mdash; on a
            day with more than one, the number in the name is ACE&rsquo;s order for the
            weekend.
          </p>
          {found.files.map((f) => (
            <label key={f.path} className="flex items-center gap-2">
              <input
                type="radio"
                name="path"
                value={f.path}
                checked={picked === f.path}
                onChange={() => setPicked(f.path)}
              />
              {f.label}
              <a
                href={`https://classic.farwestmasters.org${f.path}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-fwm-navy underline"
              >
                open
              </a>
            </label>
          ))}
          <button type="submit" disabled={!picked || previewing} className={button}>
            {previewing ? 'Fetching…' : 'Preview'}
          </button>
          {preview && !preview.ok && <span className="ml-2 text-fwm-burgundy">{preview.error}</span>}
        </form>
      )}

      {preview?.ok && preview.comparison && (
        <div className="mt-3 space-y-3">
          {blockers.length > 0 && (
            <div className="rounded-lg border border-fwm-burgundy/40 bg-fwm-burgundy/5 px-4 py-3">
              <p className="font-medium text-fwm-burgundy">This file cannot be imported</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {blockers.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
              {(preview.mismatches?.length ?? 0) > 0 && (
                <ul className="mt-2 space-y-0.5 text-neutral-700 dark:text-neutral-300">
                  {preview.mismatches!.slice(0, 10).map((m) => (
                    <li key={m.name}>
                      {m.name}: ACE {m.published.toFixed(2)}, computed{' '}
                      {m.computed?.toFixed(2) ?? 'nothing'}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <Comparison summary={preview.comparison} />

          {(preview.unmatched?.length ?? 0) > 0 && (
            <div className="rounded-r-lg border-l-[3px] border-fwm-amber bg-fwm-amber/10 px-4 py-3">
              <p className="font-medium text-fwm-amber-text">
                {preview.unmatched!.length} racers match nobody
              </p>
              <p className="mt-1 text-neutral-700 dark:text-neutral-300">
                ACE carries names only. They are still scored and shown, with no member
                record attached: {preview.unmatched!.join('; ')}.
              </p>
            </div>
          )}
          {(preview.matchedByName?.length ?? 0) > 0 && (
            <p className="text-neutral-600">
              Matched by name alone (one member has that name, and they were not in the
              preliminary results): {preview.matchedByName!.join('; ')}.
            </p>
          )}

          <PreviewTable rows={preview.rows ?? []} />

          <form action={importAction} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="race_id" value={raceId} />
            <input type="hidden" name="path" value={preview.path ?? ''} />
            <input type="hidden" name="hash" value={preview.hash ?? ''} />
            <button type="submit" disabled={!canImport || importing} className={button}>
              {importing ? 'Importing…' : 'Import official results'}
            </button>
            {result?.ok && (
              <span className="text-fwm-teal-text">Imported {result.imported} official results.</span>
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

function Comparison({ summary }: { summary: NonNullable<OfficialState['comparison']> }) {
  if (!summary.hadPreliminary) {
    return (
      <p className="text-neutral-600">
        No preliminary import for this race, so there is nothing to compare against.
      </p>
    )
  }
  if (summary.incomplete) {
    return (
      <p className="text-neutral-600">
        The preliminary import had only run 1, so it cannot be compared racer by racer.
      </p>
    )
  }
  if (summary.needsALook.length === 0) {
    return (
      <p className="text-fwm-teal-text">
        Matches the preliminary results: {summary.identical} racers unchanged
        {summary.nonStartersDropped ? `, ${summary.nonStartersDropped} non-starters dropped as usual` : ''}.
      </p>
    )
  }
  const groups = new Map<string, string[]>()
  for (const d of summary.needsALook) groups.set(d.outcome, [...(groups.get(d.outcome) ?? []), d.detail])
  return (
    <div className="rounded-r-lg border-l-[3px] border-fwm-amber bg-fwm-amber/10 px-4 py-3">
      <p className="font-medium text-fwm-amber-text">
        {summary.needsALook.length} changes from the preliminary results to look at
      </p>
      <p className="mt-1 text-neutral-700 dark:text-neutral-300">
        {summary.identical} unchanged
        {summary.nonStartersDropped ? `, ${summary.nonStartersDropped} non-starters dropped as usual` : ''}.
      </p>
      {[...groups].map(([outcome, lines]) => (
        <div key={outcome} className="mt-2">
          <p className="font-medium">{OUTCOME[outcome] ?? outcome}</p>
          <ul className="list-disc pl-5 text-neutral-700 dark:text-neutral-300">
            {lines.map((l) => (
              <li key={l}>{l.replace(/^\w+: /, '')}</li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}
