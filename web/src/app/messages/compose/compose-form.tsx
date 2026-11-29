'use client'

/**
 * Message composer.
 *
 * The important behaviour here is cost visibility. SMS bills per segment per
 * recipient, so the difference between a 288-character message and a 289-character
 * one is nearly three hundred extra messages — invisible unless the screen says so.
 *
 * Length rules and their reasoning: migration/sms-limits.md
 */

import { Fragment, useMemo, useRef, useState, useTransition } from 'react'
import { useFormStatus } from 'react-dom'
import { sendMessage } from './send'
import {
  additionsLength,
  checkSendability,
  composeBody,
  countEmoji,
  fixSmartCharacters,
  remainingNonGsmCharacters,
} from '@/lib/sms/segments'
import {
  PLACEHOLDERS,
  describePlaceholders,
  findPlaceholders,
  type MessageTemplate,
} from '@/lib/templates'
import { TemplatePicker, type RaceOption } from './template-picker'
import { PersonPicker, type PersonOption } from './person-picker'
import { SaveAsTemplate } from './save-as-template'
import { resolveAudienceAction } from './audience'
import { formatPhone } from '@/lib/format'
import type { WeekendOption } from '@/lib/race-weekends'

export interface Officer {
  id: string
  name: string
  phone: string
}

export interface ComposeSettings {
  warnSegments: number
  maxSegments: number
  maxEmoji: number
  /** Opt-out line appended to every message. Empty only if Twilio adds its own. */
  optOutText: string
  defaultReplyNotice: string
  /** The stored intro text, used when the intro audience is selected. */
  introText: string
  /** Estimated USD per outbound segment — see app_settings, verify against invoices */
  costPerSegmentUsd: number
}

/**
 * Format an estimated cost.
 *
 * Always shown with a `~` and the word "est." Rates vary by carrier and volume, so
 * presenting this as an exact figure would be misleading — it is here to inform a
 * decision, not to reconcile against a bill.
 *
 * Sub-cent amounts show as `<$0.01` rather than rounding to `$0.00`, which would
 * read as free.
 */
function formatEstimatedCost(dollars: number): string {
  if (dollars === 0) return '$0.00'
  if (dollars < 0.01) return '<$0.01'
  return `~$${dollars.toFixed(2)}`
}

const CATEGORIES = [
  { value: 'race', label: 'Race' },
  { value: 'membership', label: 'Membership' },
  { value: 'general', label: 'General' },
  { value: 'intro', label: 'Intro / consent' },
] as const

export interface AudienceOption {
  kind: string
  series?: string
  raceIds?: string[]
  groupId?: string
  label: string
  /** The heading it is listed under, when it has one. */
  heading?: string
}

export interface AudienceResult {
  kind: string
  label: string
  recipientCount: number
  consideredCount: number
  excluded: { reason: string; count: number }[]
  incompleteConsent: boolean
  unavailableReason?: string
}

export function ComposeForm({
  officers,
  settings,
  categoryDefaults,
  audiences,
  audience: initialAudience,
  templates,
  races,
  people,
  selectedPersonIds: initialPersonIds,
  officerName,
  officerPhone: initialOfficerPhone,
  selectedSeries: initialSeries,
  selectedRaceIds: initialRaceIds,
  raceOptions = [],
  initialQuick = false,
  selectedGroupId: initialGroupId,
  filterParams,
  prefillBody,
  prefillPurpose,
}: {
  officers: Officer[]
  settings: ComposeSettings
  /** category -> officer id, so picking a category pre-selects who answers */
  categoryDefaults: Record<string, string>
  audiences: AudienceOption[]
  audience: AudienceResult
  /** Saved wording an officer can start from. See lib/templates.ts. */
  templates: MessageTemplate[]
  /** Races left this season, for the {venue} picker. Empty until #6. */
  races: RaceOption[]
  /** Everyone selectable as a single recipient, with why they cannot be texted. */
  people: PersonOption[]
  /** The chosen recipients, when the audience is people picked by hand. */
  selectedPersonIds?: string[]
  /** The signed-in officer's first name, for {officer name}. */
  officerName: string | null
  /** Their published contact number in E.164, or null. See migration 0030. */
  officerPhone: string | null
  selectedSeries?: string
  selectedRaceIds?: string
  selectedGroupId?: string
  /** Present when messaging a slice of the members directory. */
  filterParams?: Record<string, string>
  /** Message text to start from, when the audience has a standard wording. */
  prefillBody?: string
  /** Matching label for the log. */
  prefillPurpose?: string
  /** The same choices the race-day block offered, for the simple form. */
  raceOptions?: WeekendOption[]
  /** Arrived from the race-day block: start with everything but the message hidden. */
  initialQuick?: boolean
}) {
  // --- the audience, changed in place ---
  //
  // Held as state and updated through a server action rather than by reloading the
  // page. The resolution still happens on the server against live data — see
  // ./audience.ts — so the count is as trustworthy as it was; what has gone is the
  // navigation that used to throw away whatever had been typed.
  //
  // The URL is kept in step with history.replaceState so a refresh or a shared link
  // still lands on the same audience, without React remounting anything.
  const [audience, setAudience] = useState(initialAudience)
  const [selectedGroupId, setSelectedGroupId] = useState(initialGroupId)
  const [selectedPersonIds, setSelectedPersonIds] = useState(initialPersonIds ?? [])
  const [selectedSeries, setSelectedSeries] = useState(initialSeries)
  const [selectedRaceIds, setSelectedRaceIds] = useState(initialRaceIds)
  const [switching, startSwitching] = useTransition()

  const recipientCount = audience.recipientCount
  const [category, setCategory] = useState<string>(initialQuick ? 'race' : 'general')
  // Starts from the audience's standard wording when there is one — the intro
  // text. Editable afterwards: it is a starting point, not a locked template.
  const [body, setBody] = useState(prefillBody ?? '')
  const [repliesMonitored, setRepliesMonitored] = useState(!initialQuick)
  const [replyNotice, setReplyNotice] = useState(settings.defaultReplyNotice)
  const [replyTo, setReplyTo] = useState<string>(categoryDefaults.general ?? '')
  const [autoFixed, setAutoFixed] = useState<string[]>([])
  // Held here rather than in the picker so that saving a contact number mid-compose
  // updates every placeholder that depends on it, not just the one being filled.
  const [officerPhone, setOfficerPhone] = useState(initialOfficerPhone)
  // Controlled, so choosing a template can fill it with the template's name. Left as
  // an uncontrolled input it would keep whatever was typed first and silently ignore
  // the template — the field would look like it simply did not work.
  /* "Race announcement — Mammoth Mountain GS, 5 December". The purpose is what
     makes the send log readable months later, and the simple form does not ask
     for it — so it is written from the audience rather than left blank. */
  const [purpose, setPurpose] = useState(
    prefillPurpose ?? (initialQuick ? `Race announcement — ${audience.label}` : '')
  )

  /**
   * The simple form, for a message sent from the race-day block.
   *
   * Melissa, 2026-11-27, on what an officer on a hill in snow needs: a message
   * box and nothing else. Category, reply handling and purpose all have one
   * right answer for a race announcement, so they are decided here and posted
   * as hidden fields rather than asked about.
   *
   * A TOGGLE RATHER THAN A SEPARATE SCREEN, and state rather than the URL: the
   * full form is one tap away and comes back with whatever has been typed
   * still in it. A second route would have meant a second copy of the sending,
   * the cost limits, the duplicate check and the consent gate, and those are
   * the parts that must never diverge.
   */
  const [quick, setQuick] = useState(initialQuick)

  const bodyRef = useRef<HTMLTextAreaElement>(null)

  /**
   * Change who the message goes to, keeping everything already written.
   *
   * Note what is deliberately NOT reset: the body, the purpose, the category, the
   * reply settings. Changing your mind about the recipient is not changing your mind
   * about the message, and the old behaviour — a page load that silently cleared the
   * lot — punished the most ordinary sequence there is.
   */
  function changeAudience(next: {
    kind: string
    groupId?: string
    personIds?: string[]
    series?: string
    raceIds?: string
  }) {
    setSelectedGroupId(next.groupId)
    setSelectedPersonIds(next.personIds ?? [])
    setSelectedSeries(next.series)
    setSelectedRaceIds(next.raceIds)

    // Keep the address bar honest without a navigation, so a refresh or a link
    // shared with another officer lands in the same place. replaceState rather than
    // router.replace: this must not re-render the route, because re-rendering it is
    // what used to lose the message.
    const params = new URLSearchParams()
    if (next.kind) params.set('audience', next.kind)
    if (next.groupId) params.set('group', next.groupId)
    if (next.personIds?.length) params.set('people', next.personIds.join(','))
    if (next.series) params.set('series', next.series)
    if (next.raceIds) params.set('races', next.raceIds)
    window.history.replaceState(null, '', `?${params.toString()}`)

    if (!next.kind) {
      setAudience({
        kind: '',
        label: '',
        recipientCount: 0,
        consideredCount: 0,
        excluded: [],
        incompleteConsent: false,
        unavailableReason: 'Choose who this message goes to.',
      })
      return
    }

    startSwitching(async () => {
      const resolved = await resolveAudienceAction({
        kind: next.kind as Parameters<typeof resolveAudienceAction>[0]['kind'],
        groupId: next.groupId,
        personIds: next.personIds,
        series: next.series,
        raceIds: next.raceIds?.split(',').filter(Boolean),
        filterParams,
      })
      setAudience(resolved)

      // The intro audience has standard wording. Filled in only when there is
      // nothing to overwrite — the entire point of this change is that switching
      // audience does not clobber what you wrote.
      if (
        resolved.kind === 'intro_pending' &&
        !body.trim() &&
        settings.introText.trim()
      ) {
        setBody(settings.introText)
        setPurpose('Intro text')
      }
    })
  }

  /**
   * Put a blank where the cursor is.
   *
   * Inserts the placeholder LITERALLY — `{first name}`, not the name of whoever is
   * selected. That is what makes writing a template from scratch possible: you type
   * the message with blanks in it, save it as a template while the blanks are still
   * blanks, and only then fill them in and send. Resolving on insert would give you a
   * finished message and nothing worth keeping.
   *
   * The send stays blocked until every blank is closed, so this cannot leak braces
   * into a real text.
   */
  function insertAtCursor(snippet: string) {
    const field = bodyRef.current
    const at = field?.selectionStart ?? body.length
    const to = field?.selectionEnd ?? at

    const next = body.slice(0, at) + snippet + body.slice(to)
    setBody(next)

    // Put the caret after what was just inserted, so typing carries on where the
    // sentence was rather than at the end of the message.
    requestAnimationFrame(() => {
      if (!field) return
      field.focus()
      field.setSelectionRange(at + snippet.length, at + snippet.length)
    })
  }

  /**
   * Smart punctuation is corrected as it is typed or pasted, rather than offered as
   * a prompt. The correction lands in the box, so what is on screen is what will be
   * sent — and a prompt would not help anyway, since the offending character is
   * invisible.
   */
  function handleBodyChange(next: string) {
    const { text, replaced, changed } = fixSmartCharacters(next)
    setBody(text)
    setAutoFixed(changed ? replaced : [])
  }

  /** Changing category moves the reply contact to whoever normally handles it. */
  function handleCategoryChange(next: string) {
    setCategory(next)
    const preferred = categoryDefaults[next]
    if (preferred) setReplyTo(preferred)
  }

  // Everything the app adds after the sender stops typing, and still charges them
  // for: the opt-out line on every message, plus the reply notice when replies are
  // not being watched.
  const additions = useMemo(
    () => ({
      replyNotice: repliesMonitored ? null : replyNotice,
      optOutText: settings.optOutText,
    }),
    [repliesMonitored, replyNotice, settings.optOutText]
  )

  // The message exactly as it will arrive. Shown below, and measured here — one
  // function builds both, so the counter cannot promise something the send breaks.
  const composed = useMemo(() => composeBody(body, additions), [body, additions])

  const verdict = useMemo(
    () =>
      checkSendability(body, recipientCount, {
        appendedLength: additionsLength(body, additions),
        warnSegments: settings.warnSegments,
        maxSegments: settings.maxSegments,
        maxEmoji: settings.maxEmoji,
      }),
    [body, recipientCount, additions, settings]
  )

  const specialChars = useMemo(() => remainingNonGsmCharacters(body), [body])
  const emoji = countEmoji(body)

  // Blanks still in the message. This is the whole safety property of templates:
  // "Please give me a call at {officer phone}" must never reach a member, and neither
  // must the version where the placeholder was silently dropped and the sentence just
  // stops. Send is blocked until every blank is closed, and send.ts checks again
  // server-side because this page can be stale.
  const unresolved = useMemo(() => findPlaceholders(body), [body])

  const canSend =
    body.trim().length > 0 &&
    !verdict.blocked &&
    recipientCount > 0 &&
    unresolved.length === 0

  return (
    <form action={sendMessage} className="space-y-6">
      {/* The audience travels with the form, but the server re-resolves it from
          these keys rather than trusting any recipient list from the browser. */}
      <input type="hidden" name="audience_kind" value={audience.kind} />
      <input type="hidden" name="group_id" value={selectedGroupId ?? ''} />
      <input type="hidden" name="series" value={selectedSeries ?? ''} />
      <input type="hidden" name="race_ids" value={selectedRaceIds ?? ''} />
      <input type="hidden" name="person_ids" value={selectedPersonIds.join(',')} />
      {/* The filter travels as parameters, not as a list of people. The server
          re-resolves it, so this cannot decide who receives anything. */}
      {filterParams && (
        <>
          <input type="hidden" name="f_membership" value={filterParams.membership ?? ''} />
          <input type="hidden" name="f_texting" value={filterParams.filter ?? ''} />
          <input type="hidden" name="f_missing" value={filterParams.missing ?? ''} />
          <input type="hidden" name="f_q" value={filterParams.q ?? ''} />
          <input type="hidden" name="f_weekend" value={filterParams.weekend ?? ''} />
        </>
      )}
      {/* One panel with divided sections, matching the send log and the members
          directory: the compose screen is one task, not five loose controls
          scattered on the page background. */}
      <div className="overflow-hidden rounded-lg border border-neutral-200 bg-surface dark:border-neutral-800">
      {/* --- who this goes to; first, because it changes everything below ---

          In the simple form this is the race-day block's own choices rather
          than every audience the club has. Melissa, 2026-11-27: it stays
          visible "so they can confirm who they selected on the previous
          screen", and should be "the selections that were available on the
          previous screen" — so changing your mind between the weekend and one
          day does not mean going back. */}
      {quick && raceOptions.length > 0 ? (
        <section className="border-b border-neutral-200 bg-neutral-50 px-5 py-4 dark:border-neutral-800 dark:bg-neutral-900/50">
          <p className="text-sm font-medium text-fwm-navy">Sending to</p>
          <ul className="mt-2 space-y-1">
            {raceOptions.map((o) => {
              const value = o.raceIds.join(',')
              const on = value === (selectedRaceIds ?? '')
              return (
                <li key={value}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => changeAudience({ kind: 'race', raceIds: value })}
                    className={`flex w-full items-center justify-between gap-3 rounded-md px-3 py-2.5 text-left text-sm ${
                      on
                        ? 'bg-fwm-navy font-medium text-white dark:text-neutral-950'
                        : 'border border-neutral-300 bg-surface dark:border-neutral-700'
                    }`}
                  >
                    <span>{o.label}</span>
                    <span className={on ? '' : 'text-neutral-600'}>
                      {o.reach} of {o.entered}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
          <p className="mt-2 text-sm text-neutral-600">
            Only racers who have opted in for texts are included.
          </p>
        </section>
      ) : (
      <AudiencePicker
        audiences={audiences}
        audience={audience}
        people={people}
        selectedPersonIds={selectedPersonIds}
        selectedSeries={selectedSeries}
        selectedRaceIds={selectedRaceIds}
        selectedGroupId={selectedGroupId}
        switching={switching}
        onChange={changeAudience}
      />
      )}

      {/* Placed after the audience and before everything else: which message you are
          sending decides the category, the reply contact and the wording, so choosing
          it first means the rest of the form is answering a question you have already
          asked. */}
      {!quick && (
      <TemplatePicker
        templates={templates}
        races={races}
        officerName={officerName}
        officerPhone={officerPhone}
        onOfficerPhoneSaved={setOfficerPhone}
        // The member being contacted, for {first name}. Only ever set when the
        // audience is one person — a bulk send has no per-person name to fill, which
        // is why the picker refuses a template that asks for one.
        memberFirstName={
          audience.kind === 'people' && selectedPersonIds.length === 1
            ? (people.find((p) => p.id === selectedPersonIds[0])?.firstName ?? null)
            : null
        }
        body={body}
        onBodyChange={setBody}
        onPurposeChange={setPurpose}
        recipientCount={recipientCount}
      />
      )}

      {/* Hidden in the simple form, still posted. A race announcement has one
          right category and nobody waiting on replies, so those are decided
          rather than asked — but they are the same values the full form would
          have sent, carried in the same fields. */}
      {quick && (
        <>
          <input type="hidden" name="category" value={category} />
          <input type="hidden" name="reply_person_id" value="" />
          <input type="hidden" name="replies_monitored" value={repliesMonitored ? 'on' : ''} />
          <input type="hidden" name="reply_notice" value={replyNotice} />
          <input type="hidden" name="purpose" value={purpose} />
        </>
      )}

      {!quick && (
      <section className="grid gap-4 border-b border-neutral-200 px-5 py-4 sm:grid-cols-2 dark:border-neutral-800">
        <label className="block">
          <span className="text-sm font-medium">Category</span>
          <select
            name="category"
            value={category}
            onChange={(e) => handleCategoryChange(e.target.value)}
            className="mt-1 w-full rounded-md border border-neutral-300 bg-transparent px-3 py-2 text-sm dark:border-neutral-700"
          >
            {CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="text-sm font-medium">Replies go to</span>
          <select
            name="reply_person_id"
            value={replyTo}
            onChange={(e) => setReplyTo(e.target.value)}
            className="mt-1 w-full rounded-md border border-neutral-300 bg-transparent px-3 py-2 text-sm dark:border-neutral-700"
          >
            <option value="">Default forwarding number</option>
            {officers.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name} · {formatPhone(o.phone)}
              </option>
            ))}
          </select>
        </label>
      </section>
      )}

      {/* --- reply handling --- */}
      {!quick && (
      <section className="border-b border-neutral-200 px-5 py-4 dark:border-neutral-800">
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={!repliesMonitored}
            onChange={(e) => setRepliesMonitored(!e.target.checked)}
            className="mt-1"
          />
          {/* The action reads the positive form; the checkbox shows the negative
              because "nobody is watching" is the exceptional case worth ticking. */}
          <input type="hidden" name="replies_monitored" value={repliesMonitored ? 'on' : ''} />
          <span className="text-sm">
            <span className="font-medium">Nobody is watching for replies</span>
            <span className="mt-0.5 block text-neutral-600">
              Replies are still received and logged, but not forwarded to anyone&rsquo;s
              phone. Each person who replies gets one automatic acknowledgement.
              STOP still works.
            </span>
          </span>
        </label>

        {!repliesMonitored && (
          <label className="mt-3 block">
            <span className="text-sm font-medium">
              Notice added to the message
              <span className="ml-2 font-normal text-neutral-600">
                {replyNotice.length} characters
              </span>
            </span>
            <input
              name="reply_notice"
              value={replyNotice}
              onChange={(e) => setReplyNotice(fixSmartCharacters(e.target.value).text)}
              className="mt-1 w-full rounded-md border border-neutral-300 bg-transparent px-3 py-2 text-sm dark:border-neutral-700"
            />
          </label>
        )}
      </section>
      )}

      {/* Short label stored with the message. Cheap to type, and it is what makes
          the log readable months later. */}
      {!quick && (
      <label className="block border-b border-neutral-200 px-5 py-4 dark:border-neutral-800">
        <span className="text-sm font-medium">
          Purpose <span className="font-normal text-neutral-600">(for the log)</span>
        </span>
        <input
          name="purpose"
          value={purpose}
          onChange={(e) => setPurpose(e.target.value)}
          placeholder="Type your subject here"
          className="mt-1 w-full rounded-md border border-neutral-300 bg-transparent px-3 py-2 text-sm dark:border-neutral-700"
        />
      </label>
      )}

      {/* --- message --- */}
      <section className="px-5 py-4">
        <label className="block">
          <span className="text-sm font-medium">Message</span>
          <textarea
            ref={bodyRef}
            name="body"
            value={body}
            onChange={(e) => handleBodyChange(e.target.value)}
            rows={6}
            className="mt-1 w-full rounded-md border border-neutral-300 bg-transparent px-3 py-2 font-mono text-sm dark:border-neutral-700"
            placeholder="Compose your message here"
          />
        </label>

        {!quick && <InsertBlank onInsert={insertAtCursor} />}

        {/* The way in and out of the simple form. A toggle rather than a link,
            so nothing typed is lost either way — and so the simple form is
            never a trap when a message turns out to need a template or a
            different category. */}
        <p className="mt-3">
          <button
            type="button"
            onClick={() => setQuick((v) => !v)}
            className="text-sm text-neutral-600 underline"
          >
            {quick ? 'Show all options' : 'Hide extra options'}
          </button>
        </p>

        {autoFixed.length > 0 && (
          <p className="mt-2 text-sm text-neutral-600">
            Adjusted for SMS: {autoFixed.join(', ')} replaced with plain equivalents.
          </p>
        )}

        {/* Said next to the message rather than only at the button, because the fix
            is here: the placeholder is a few characters away in the box above. */}
        {/* Recomputed from the message on every keystroke, so closing one blank drops
            it from this list immediately and the remaining ones stay named. The
            advice is per blank on purpose: there is no field above for a member's
            name, so telling somebody to "fill it in above" sends them looking for a
            control that does not exist. */}
        {unresolved.length > 0 && (
          <p
            className="mt-2 rounded border border-fwm-burgundy/35 bg-fwm-burgundy/5 px-3 py-2 text-sm"
            role="alert"
          >
            {describePlaceholders(unresolved.map((u) => `{${u}}`))}{' '}
            {unresolved.some((u) => PLACEHOLDERS[u]?.source === 'member') && (
              <>
                Type the member&rsquo;s name straight over{' '}
                <code>{'{first name}'}</code> &mdash; these messages go to one person
                at a time.{' '}
              </>
            )}
            {unresolved.some((u) =>
              ['race', 'typed', 'officer'].includes(PLACEHOLDERS[u]?.source ?? '')
            ) && <>Fill the rest in above. </>}
            {unresolved.some((u) => !(u in PLACEHOLDERS)) && (
              <>Anything the system cannot fill has to be typed over. </>
            )}
          </p>
        )}

        {/* Offered where the message is, because the moment somebody knows it is
            worth keeping is the moment they finish writing it — not later, in a
            screen they would have to remember to go to. */}
        <SaveAsTemplate
          body={body}
          purpose={purpose}
          officerName={officerName}
          officerPhone={officerPhone}
          memberFirstName={
            // Only when exactly one person is chosen. One message body goes to
            // everybody, so with two recipients there is no name to fill in — and
            // filling in the first one's would address the second by the wrong name.
            audience.kind === 'people' && selectedPersonIds.length === 1
              ? (people.find((p) => p.id === selectedPersonIds[0])?.firstName ?? null)
              : null
          }
        />

        {/* The message as it will actually arrive. A counter can be argued with;
            seeing the reply notice and the opt-out line in place cannot. */}
        {body.trim() && (
          <div className="mt-3 rounded-lg border border-neutral-200 bg-surface bg-neutral-50 p-3 dark:border-neutral-800 dark:bg-neutral-900/50">
            <p className="text-sm font-medium text-neutral-600">
              What arrives on the phone
            </p>
            <p className="mt-2 whitespace-pre-wrap font-mono text-sm">
              {body.trim()}
              {/* The additions greyed, so it is obvious which words the sender
                  typed and which the system is adding on their behalf. */}
              <span className="text-neutral-600">
                {composed.slice(body.trim().length)}
              </span>
            </p>
          </div>
        )}
      </section>

      {/* --- cost, always visible --- */}
      <CostSummary
        verdict={verdict}
        recipientCount={recipientCount}
        specialChars={specialChars}
        emoji={emoji}
        maxEmoji={settings.maxEmoji}
        costPerSegmentUsd={settings.costPerSegmentUsd}
        typedLength={body.length}
      />

      </div>

      <SendButton
        canSend={canSend}
        recipientCount={recipientCount}
        blockedByPlaceholder={unresolved.length > 0}
      />
    </form>
  )
}

/**
 * Insert a blank into the message.
 *
 * This is the answer to "how do I write a template from scratch?" — without it you
 * would have to know that the syntax is braces, and that the name inside is `first
 * name` rather than `firstName` or `member name`. A control that inserts the right
 * thing is better documentation than documentation.
 *
 * Labelled by what each one means in the sentence rather than by its syntax, because
 * the person clicking is thinking "their name here", not "{first name}". The braces
 * are shown too, so the connection to what lands in the box is visible.
 */
function InsertBlank({ onInsert }: { onInsert: (snippet: string) => void }) {
  return (
    <div className="mt-3 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">Insert a blank</span>
        {Object.keys(PLACEHOLDERS).map((name) => (
          <button
            key={name}
            type="button"
            onClick={() => onInsert(`{${name}}`)}
            className="rounded-full border border-neutral-300 px-2.5 py-1 font-mono text-sm text-neutral-700 hover:border-neutral-500 dark:border-neutral-700 dark:text-neutral-300 dark:hover:border-neutral-500"
          >
            {`{${name}}`}
          </button>
        ))}
      </div>

      {/* Written out on the page rather than left to a tooltip. A tooltip is only
          found by someone who already suspects it is there, and this list is the
          answer to "what can I put in a message?" — the question somebody has before
          they know these exist at all. */}
      <dl className="mt-3 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
        {Object.entries(PLACEHOLDERS).map(([name, spec]) => (
          <Fragment key={name}>
            <dt className="font-mono text-neutral-700 dark:text-neutral-300">
              {`{${name}}`}
            </dt>
            <dd className="text-neutral-600 sm:mt-0">{spec.description}</dd>
          </Fragment>
        ))}
      </dl>

      {/* Both paths, said plainly. Inserting a blank does not commit anybody to
          making a template — most messages are written once and sent once, and
          {first name} is useful in those simply because it fills itself in. */}
      <p className="mt-3 text-sm text-neutral-600">
        Blanks stay as written while you compose, then fill in below. A message with a
        blank left in it cannot be sent.
      </p>
      <p className="mt-1 text-sm text-neutral-600">
        Use them in a one-off message and send it, or save the message as a template
        first &mdash; with the blanks still blank &mdash; and reuse it. Neither
        requires the other.
      </p>
    </div>
  )
}

/**
 * The Send button, and the pending state that matters more than it does.
 *
 * A send to ninety people takes minutes: a single Twilio number emits roughly one
 * segment per second, and the action does not return until it has worked through
 * the list. For that whole time the page looks idle.
 *
 * Left as an ordinary button, a second click starts a SECOND send — a new message
 * with the same audience, every member texted twice, at double the cost. The
 * per-recipient unique index does not help: it prevents duplicates within one
 * message, and this would be two.
 *
 * So while sending, the button is replaced rather than disabled. There is nothing
 * left to click.
 */
function SendButton({
  canSend,
  recipientCount,
  blockedByPlaceholder,
}: {
  canSend: boolean
  recipientCount: number
  /** A blank is still in the message. Named on the button so it is not a mystery. */
  blockedByPlaceholder: boolean
}) {
  const { pending } = useFormStatus()

  if (pending) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex items-center gap-2 rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white dark:bg-white dark:text-neutral-900"
      >
        <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" opacity="0.25" />
          <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        </svg>
        Sending to {recipientCount} {recipientCount === 1 ? 'person' : 'people'}…
      </div>
    )
  }

  return (
    <button
      type="submit"
      disabled={!canSend}
      className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-40 dark:bg-white dark:text-neutral-900"
    >
      {recipientCount === 0
        ? 'No recipients'
        : blockedByPlaceholder
          ? 'Fill in the blanks first'
          : `Send to ${recipientCount} ${recipientCount === 1 ? 'person' : 'people'}`}
    </button>
  )
}

/**
 * The cost panel.
 *
 * Leads with total messages rather than characters, because that is the number with
 * consequences. A character count alone lets someone add one word and triple the
 * bill without noticing.
 */
function CostSummary({
  verdict,
  recipientCount,
  specialChars,
  emoji,
  maxEmoji,
  costPerSegmentUsd,
  typedLength,
}: {
  verdict: ReturnType<typeof checkSendability>
  recipientCount: number
  specialChars: string[]
  emoji: number
  maxEmoji: number
  costPerSegmentUsd: number
  /** Characters the sender actually typed, excluding anything appended */
  typedLength: number
}) {
  const { info, totalMessages, warn, blocked, reason } = verdict

  // Per-recipient cost stays meaningful with no audience loaded, where a total of
  // $0.00 would read as "sending is free" rather than "there is nobody to send to".
  const perRecipient = info.segments * costPerSegmentUsd
  const total = totalMessages * costPerSegmentUsd
  const hasAudience = recipientCount > 0

  /* THREE STATES, ONE HUE, TWO WEIGHTS. This is the only place in the app where
     "cannot send" and "this will cost you" are the same component in different
     states, so the gap between them has to survive without a second colour.
     Burgundy carries both, stepped: the blocked box is twice the wash and a
     heavier edge, and only the blocked box puts burgundy on the words. */
  const tone = blocked
    ? 'border-fwm-burgundy/50 bg-fwm-burgundy/10'
    : warn
      ? 'border-fwm-burgundy/30 bg-fwm-burgundy/5'
      : 'border-neutral-200 bg-surface dark:border-neutral-800'

  return (
    <section className={`rounded-lg border p-4 text-sm ${tone}`}>
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
        {hasAudience ? (
          <>
            <span>
              <strong>{info.segments}</strong>{' '}
              {info.segments === 1 ? 'segment' : 'segments'} × {recipientCount} ={' '}
              <strong>{totalMessages}</strong> messages
            </span>
            <span title="Approximate. Rates vary by carrier and volume; excludes monthly number and registration fees.">
              <strong>{formatEstimatedCost(total)}</strong>{' '}
              <span className="text-neutral-600">
                est. &middot; {formatEstimatedCost(perRecipient)} each
              </span>
            </span>
          </>
        ) : (
          <>
            <span>
              <strong>{info.segments}</strong>{' '}
              {info.segments === 1 ? 'segment' : 'segments'} per recipient
            </span>
            <span title="Approximate. Rates vary by carrier and volume; excludes monthly number and registration fees.">
              <strong>{formatEstimatedCost(perRecipient)}</strong>{' '}
              <span className="text-neutral-600">est. each &middot; no recipients yet</span>
            </span>
          </>
        )}
        {/* Count what was typed, not the total including appended text. The total
            is what determines segments, but showing it here reads as though the
            box already has content when it is empty. */}
        <span className="text-neutral-600">
          {typedLength} {typedLength === 1 ? 'character' : 'characters'} &middot;{' '}
          {info.remainingInSegment} left in this segment
        </span>
      </div>

      {/* Explain a shrunken budget rather than treating its cause as an error —
          emoji and accents are allowed. */}
      {info.forcedUcs2 && (
        <p className="mt-2 text-neutral-600 dark:text-neutral-400">
          {specialChars.slice(0, 6).join(' ')} {specialChars.length > 6 && '…'} —
          these reduce the limit from 160 to 70 characters per segment.
        </p>
      )}

      {emoji > 0 && (
        <p className="mt-1 text-neutral-600">
          {emoji} of {maxEmoji} emoji
        </p>
      )}

      {reason && (
        <p
          /* Burgundy words only when it is actually blocked — that is the whole
             difference between the two states. A warning reads in the ordinary
             foreground; the box around it is already doing the signalling. */
          className={`mt-2 font-medium ${blocked ? 'text-fwm-burgundy' : ''}`}
        >
          {reason}
        </p>
      )}
    </section>
  )
}

/**
 * Who the message goes to.
 *
 * Placed first on the form, and deliberately verbose about exclusions. "93 people"
 * on its own looks identical whether the club has 93 members or 293 — showing the
 * gap, and why, is what stops the consent gate silently shrinking a send with
 * nobody noticing.
 *
 * Navigates rather than holding local state: the recipient count and exclusion
 * reasons are computed on the server against live data, so the audience lives in
 * the URL and the page re-renders with real numbers rather than an estimate.
 */
function AudiencePicker({
  audiences,
  audience,
  people,
  selectedPersonIds,
  selectedSeries,
  selectedRaceIds,
  selectedGroupId,
  switching,
  onChange,
}: {
  audiences: AudienceOption[]
  audience: AudienceResult
  people: PersonOption[]
  selectedPersonIds: string[]
  selectedSeries?: string
  selectedRaceIds?: string
  selectedGroupId?: string
  /** True while the server is resolving a newly chosen audience. */
  switching: boolean
  onChange: (next: {
    kind: string
    groupId?: string
    personIds?: string[]
    series?: string
    raceIds?: string
  }) => void
  /** Present when messaging a slice of the members directory. */
  filterParams?: Record<string, string>
  /** Message text to start from, when the audience has a standard wording. */
  prefillBody?: string
  /** Matching label for the log. */
  prefillPurpose?: string
}) {
  const value =
    audience.kind === 'group'
      ? `group|${selectedGroupId ?? ''}`
      : audience.kind === 'race'
        ? `race|${selectedRaceIds ?? ''}`
        : audience.kind + (selectedSeries ? `|${selectedSeries}` : '')

  const valueOf = (a: AudienceOption) =>
    a.kind === 'group'
      ? `group|${a.groupId}`
      : a.kind === 'race'
        ? `race|${a.raceIds?.join(',')}`
        : a.kind + (a.series ? `|${a.series}` : '')
  const option = (a: AudienceOption) => (
    <option key={valueOf(a)} value={valueOf(a)}>
      {a.label}
    </option>
  )
  const headings = [...new Set(audiences.map((a) => a.heading).filter((h) => h !== undefined))]

  return (
    <section className="border-b border-neutral-200 bg-neutral-50 px-5 py-4 dark:border-neutral-800 dark:bg-neutral-900/50">
      <label className="block">
        <span className="text-sm font-medium text-fwm-navy">Send to</span>
        <select
          value={value}
          onChange={(e) => {
            const [kind, arg] = e.target.value.split('|')
            onChange({
              kind,
              groupId: kind === 'group' ? arg : undefined,
              raceIds: kind === 'race' ? arg : undefined,
              // Everything else that carries an argument carries a series.
              series:
                kind !== 'group' && kind !== 'race' && kind !== 'people'
                  ? arg
                  : undefined,
              // Switching to "select people" starts with nobody chosen; the picker
              // below appears and asks.
              personIds: undefined,
            })
          }}
          className="mt-1 w-full rounded-md border border-neutral-300 bg-transparent px-3 py-2 text-sm dark:border-neutral-700"
        >
          {/* Nothing preselected. The screen used to arrive with a test group
              already chosen, which is safe and is still a default — and a default
              that is usually right is the kind people stop reading. */}
          <option value="">Choose who this message goes to&hellip;</option>

          {/* A filtered audience is not a standing option — it exists only for the
              send you arrived with, so it is listed as the current selection and
              nowhere else. Choosing anything else abandons the filter, which is
              what someone changing the audience means. */}
          {audience.kind === 'filtered' && (
            <option value="filtered">From members: {audience.label}</option>
          )}

          {/* A race selection this list does not offer: several days picked on the
              race-day block, or a link to a race that has been and gone. Without this
              the select would hold a value matching no option and show blank. */}
          {(audience.kind === 'race' || audience.kind === 'series') &&
            !audiences.some((a) => valueOf(a) === value) && (
              <option value={value}>{audience.label}</option>
            )}

          {/* The audience the message templates were written for. Listed first
              because a one-to-one message is the common case for them. */}
          <option value="people">Select people&hellip;</option>

          {headings.map((heading) => (
            <optgroup key={heading} label={heading}>
              {audiences.filter((a) => a.heading === heading).map(option)}
            </optgroup>
          ))}
          {audiences.filter((a) => a.heading === undefined).map(option)}
        </select>
      </label>

      {audience.kind === 'people' && (
        <PersonPicker
          people={people}
          selectedIds={selectedPersonIds}
          onChange={(ids) => onChange({ kind: 'people', personIds: ids })}
        />
      )}

      <div className="mt-3 text-sm">
        {/* While the server is working out the new audience the previous count is
            still on screen and no longer true. Saying so is the whole reason this is
            a server round trip rather than a browser estimate — showing a stale
            number as though it were current would give away exactly what was gained
            by not guessing in the first place. */}
        {switching ? (
          <p className="text-neutral-600" role="status" aria-live="polite">
            Working out who that reaches&hellip;
          </p>
        ) : audience.unavailableReason ? (
          <p className="text-fwm-burgundy">
            {audience.unavailableReason}
          </p>
        ) : (
          <p>
            <strong>{audience.recipientCount}</strong>{' '}
            {audience.recipientCount === 1 ? 'person' : 'people'}
            {audience.consideredCount > audience.recipientCount && (
              <span className="text-neutral-600">
                {' '}
                of {audience.consideredCount} considered
              </span>
            )}
          </p>
        )}

        {/* Naming each exclusion turns an unexplained number into an actionable
            one — "31 have not opted in" is something someone can do something
            about. */}
        {audience.excluded.length > 0 && (
          <ul className="mt-1 space-y-0.5 text-sm text-neutral-600">
            {audience.excluded.map((e) => (
              <li key={e.reason}>
                {e.count} excluded &mdash; {e.reason}
              </li>
            ))}
          </ul>
        )}

        {/* Intro texts are the only audience where the gate is not fully satisfied,
            and it is worth saying plainly what is and is not true of it — the risk
            here is an officer assuming it reaches people who have not asked to
            hear from the club. It does not. */}
        {audience.incompleteConsent && (
          <p className="mt-2 rounded border border-fwm-burgundy/35 bg-fwm-burgundy/5 px-2 py-1 text-sm">
            Everyone here opted in on the form but has not had their intro text yet.
            Sending it completes their consent, and they move into the regular
            audiences afterwards.
          </p>
        )}
      </div>
    </section>
  )
}
