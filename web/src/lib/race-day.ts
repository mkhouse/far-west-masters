/**
 * What a race-day messaging account sees, and may text. Pure.
 *
 * Only on a day somebody races, Pacific time. The whole weekend, not just today: Melissa,
 * 2026-11-29. Saturday afternoon is when Sunday's changes go out.
 */

import {
  groupIntoWeekends,
  reachOf,
  shortDay,
  weekendOptions,
  weekendTitle,
  type RaceWeekend,
  type WeekendRace,
} from './race-weekends'

export type RaceDay =
  | { open: true; weekend: RaceWeekend }
  /** Why there is nothing to text, for the page to say. */
  | { open: false; reason: string }

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

export function raceDay(races: WeekendRace[], today: string): RaceDay {
  const weekends = groupIntoWeekends(races)
  const weekend = weekends.find((w) => w.days.some((d) => d.date === today))

  if (weekend) {
    const all = weekend.days.flatMap((d) => d.races)
    if (all.every((r) => r.entrantPersonIds.length === 0)) {
      return {
        open: false,
        reason: `${weekendTitle(weekend)}: the list of racers has not been imported, so there is nobody to text. Ask an admin or processor to import it.`,
      }
    }
    if (reachOf(all) === 0) {
      return {
        open: false,
        reason: `${weekendTitle(weekend)}: nobody racing has opted in for texts, so there is nobody to text.`,
      }
    }
    return { open: true, weekend }
  }

  const next = races
    .filter((r) => r.date > today)
    .sort((a, b) => a.date.localeCompare(b.date))[0]
  return {
    open: false,
    reason: next
      ? `Nothing to text today. This page works on race days. The next is ${shortDay(next.date)} ${MONTHS[Number(next.date.split('-')[1]) - 1]}${next.venue ? `, ${next.venue}` : ''}.`
      : 'Nothing to text. There are no more races on the schedule.',
  }
}

/** The choices on the page. Counts only: no names, numbers or ids of people. */
export interface RaceDayChoice {
  label: string
  raceIds: string[]
  reach: number
  entered: number
}

export function raceDayChoices(weekend: RaceWeekend): RaceDayChoice[] {
  return weekendOptions(weekend).map(({ label, raceIds, reach, entered }) => ({
    label,
    raceIds,
    reach,
    entered,
  }))
}

/**
 * May these races be texted today? The check that matters: it runs on the server as the
 * text is sent, whatever the page offered.
 */
export function mayText(day: RaceDay, raceIds: string[]): boolean {
  if (!day.open || raceIds.length === 0) return false
  const allowed = new Set(day.weekend.days.flatMap((d) => d.races.map((r) => r.id)))
  return raceIds.every((id) => allowed.has(id))
}
