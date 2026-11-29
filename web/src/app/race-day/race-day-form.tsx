'use client'

/**
 * Who, what, send. For an official on a hill with a phone.
 *
 * Given counts and race ids only. Nothing about any member is sent to this browser.
 */

import { useActionState, useState } from 'react'
import type { RaceDayChoice } from '@/lib/race-day'
import { analyseMessage, fixSmartCharacters } from '@/lib/sms/segments'
import { SubmitButton } from '../submit-button'
import { sendRaceDayText, type SendState } from './actions'

export function RaceDayForm({
  choices,
  appendedLength,
  maxSegments,
}: {
  choices: RaceDayChoice[]
  /** Characters the system adds after the message. */
  appendedLength: number
  maxSegments: number
}) {
  const [body, setBody] = useState('')
  const [picked, setPicked] = useState(choices.length === 1 ? 0 : -1)
  const [asking, setAsking] = useState(false)
  const [state, submit] = useActionState(async (prev: SendState, form: FormData) => {
    const result = await sendRaceDayText(prev, form)
    setAsking(false)
    // Kept when it was refused, so it can be corrected rather than typed again.
    if (result?.ok) setBody('')
    return result
  }, null)

  const choice = choices[picked]
  const { segments } = analyseMessage(body, appendedLength)
  const tooLong = body.trim() !== '' && segments > maxSegments
  const ready = !!choice && body.trim() !== '' && !tooLong

  return (
    <form action={submit} className="mt-4">
      <input type="hidden" name="race_ids" value={choice?.raceIds.join(',') ?? ''} />

      {/* Buttons, not radios: React resets a form's radios after it is submitted, which
          showed nothing chosen while the choice was still in force. */}
      <fieldset disabled={asking}>
        <legend className="text-sm font-medium">Who to text</legend>
        <div className="mt-2 space-y-2">
          {choices.map((c, i) => (
            <button
              key={c.label}
              type="button"
              aria-pressed={i === picked}
              onClick={() => setPicked(i)}
              className={`block w-full rounded-lg border px-4 py-3 text-left ${
                i === picked
                  ? 'border-fwm-navy bg-fwm-navy text-background'
                  : 'border-neutral-300 bg-surface dark:border-neutral-700'
              }`}
            >
              <span className="block font-medium">{c.label}</span>
              <span className="block text-sm">
                {c.reach} of the {c.entered} racing have opted in for texts
              </span>
            </button>
          ))}
        </div>
      </fieldset>

      <label className="mt-5 block">
        <span className="text-sm font-medium">Message</span>
        <textarea
          name="body"
          rows={5}
          value={body}
          readOnly={asking}
          // Phones type curly quotes, which can double what a text costs.
          onChange={(e) => setBody(fixSmartCharacters(e.target.value).text)}
          className="mt-1 w-full rounded-md border border-neutral-300 bg-surface px-3 py-2 dark:border-neutral-700"
        />
      </label>
      {tooLong && (
        <p className="mt-1 text-sm text-fwm-burgundy">
          Too long to send. Shorten it: the limit is {maxSegments} texts each, and this is{' '}
          {segments}.
        </p>
      )}

      {asking && choice ? (
        <div className="mt-4 rounded-md border border-neutral-300 bg-surface p-3 dark:border-neutral-700">
          <p className="text-sm">
            Text {choice.reach} {choice.reach === 1 ? 'person' : 'people'} now? It cannot be
            unsent.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-4">
            <SubmitButton
              pending="Sending. This can take a minute…"
              className="rounded-lg bg-fwm-navy px-5 py-3 font-medium text-background"
            >
              Yes, send it
            </SubmitButton>
            <button
              type="button"
              onClick={() => setAsking(false)}
              className="text-sm text-neutral-600 underline"
            >
              Change it
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={!ready}
          onClick={() => setAsking(true)}
          className="mt-4 rounded-lg bg-fwm-navy px-5 py-3 font-medium text-background disabled:opacity-40"
        >
          {choice ? `Text ${choice.reach} of ${choice.entered}` : 'Choose who to text'}
        </button>
      )}

      {state && (
        <p
          role={state.ok ? 'status' : 'alert'}
          className={`mt-3 text-sm ${state.ok ? 'text-fwm-teal-text' : 'text-fwm-burgundy'}`}
        >
          {state.message}
        </p>
      )}
    </form>
  )
}
