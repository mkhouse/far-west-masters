import { filterToParams, type MemberFilter } from './member-filters'

/**
 * What defined an audience beyond its kind, as stored on the message.
 *
 * Two jobs: the log can say exactly who was messaged, and the duplicate check can tell
 * two audiences of one kind apart. "Start delayed an hour" to Saturday and then to
 * Sunday is two messages, not a double-click.
 *
 * Sorted, so the same people or races picked in another order are the same audience.
 */
export function audienceRecord(
  kind: string,
  opts: { filter?: MemberFilter; personIds?: string[]; raceIds?: string[] }
): Record<string, string> | null {
  if (kind === 'filtered' && opts.filter) return filterToParams(opts.filter)
  if (kind === 'people' && opts.personIds?.length) {
    return { person_ids: [...opts.personIds].sort().join(',') }
  }
  if (kind === 'race' && opts.raceIds?.length) {
    return { race_ids: [...opts.raceIds].sort().join(',') }
  }
  return null
}
