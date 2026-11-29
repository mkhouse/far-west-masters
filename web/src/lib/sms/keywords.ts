/** What a member's text asks for. Pure. */

/** Words Twilio treats as opt-out. Recorded here as well, never only there. */
const STOP_WORDS = new Set(['stop', 'stopall', 'unsubscribe', 'cancel', 'end', 'quit', 'stop all'])

/** Words Twilio treats as opt-in, undoing a previous STOP. */
const START_WORDS = new Set(['start', 'yes', 'unstop'])

export type Keyword = 'stop' | 'start' | null

/**
 * "Yes" is also how people answer a question. It is only a START from somebody who has
 * opted out; from anybody else it is a reply, and an officer should see it.
 */
export function keyword(body: string, optedOut: boolean): Keyword {
  const word = body.trim().toLowerCase().replace(/[^a-z ]/g, '')
  if (STOP_WORDS.has(word)) return 'stop'
  if (!START_WORDS.has(word)) return null
  return word === 'yes' && !optedOut ? null : 'start'
}
