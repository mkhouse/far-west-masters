import 'server-only'

/**
 * Everyone in the members directory, with what the filters need to know about them.
 *
 * THE ONLY WAY TO APPLY A DIRECTORY FILTER. `people` does not say who is a current
 * member or who is racing; those are looked up and attached here. Until 2026-11-29 the
 * directory attached them and the send path did not, so "Active" would have texted
 * nobody and "Inactive" would have texted current members too. The directory, the
 * compose count and the send now all come through here, so they cannot disagree.
 *
 * No consent gate: callers that send apply it on top.
 */

import { introFailures, withIntroFailures } from './intro-failures'
import {
  FILTER_COLUMNS,
  applyFilter,
  type FilterablePerson,
  type MemberFilter,
} from './member-filters'
import { membersForSeason, membershipContext, type ImportFreshness } from './membership'
import { loadWeekendRaces } from './race-weekend-data'
import { offeredWeekends, pacificDate, type RaceWeekend } from './race-weekends'
import { supabaseAdmin } from './supabase/admin'

export interface Directory {
  people: FilterablePerson[]
  /** Race weekends offered as filters today. */
  weekends: RaceWeekend[]
  freshness: ImportFreshness
}

export async function loadDirectory(today: string = pacificDate()): Promise<Directory> {
  const [rows, failures, { display, freshness }, races] = await Promise.all([
    supabaseAdmin()
      .from('people')
      .select(FILTER_COLUMNS)
      .order('last_name')
      .order('first_name')
      .then((r) => r.data),
    introFailures(),
    membershipContext(),
    loadWeekendRaces(),
  ])
  const members = await membersForSeason(display.season)
  const weekends = offeredWeekends(races, today)

  const racing = new Map<string, Set<string>>()
  for (const w of weekends) {
    for (const race of w.days.flatMap((d) => d.races)) {
      for (const id of race.entrantPersonIds) {
        racing.set(id, (racing.get(id) ?? new Set<string>()).add(w.firstDate))
      }
    }
  }

  const people = withIntroFailures(
    (rows ?? []) as unknown as FilterablePerson[],
    failures
  ).map((p) => ({
    ...p,
    is_member: members.has(p.id),
    race_weekends: [...(racing.get(p.id) ?? [])],
  }))

  return { people, weekends, freshness }
}

/** The people a directory filter selects, as the directory itself would show them. */
export async function peopleMatching(filter: MemberFilter): Promise<FilterablePerson[]> {
  return applyFilter((await loadDirectory()).people, filter)
}
