/**
 * How public results read: grouping, order and labels. Pure, so it is testable
 * without a database.
 */

export interface PublicResult {
  id: string
  competitor_name: string
  gender: 'M' | 'F'
  age_class: string
  is_open_class: boolean
  run1: string | null
  run2: string | null
  total_seconds: number | string | null
  total_display: string | null
  class_rank: number | null
  race_points: number | string | null
  class_points: number | null
  open_rank: number | null
  open_race_points: number | string | null
  open_class_points: number | null
}

export interface ResultLine {
  id: string
  place: string
  name: string
  /** Shown beside Open racers: their own age class. */
  ageClass: string | null
  run1: string | null
  run2: string | null
  total: string
  racePoints: string
  classPoints: string
}

export interface ResultGroup {
  key: string
  label: string
  lines: ResultLine[]
}

/** `M5` / `F13` / `MOpen`: the group a row is shown under. */
export const groupKey = (r: { gender: 'M' | 'F'; age_class: string; is_open_class: boolean }) =>
  r.is_open_class ? `${r.gender}Open` : r.age_class

/** Men then women; age classes in number order, then Open. */
export function compareGroups(a: string, b: string): number {
  const order = (g: string) => [g.startsWith('F') ? 1 : 0, g.endsWith('Open') ? 99 : Number(g.slice(1)) || 98]
  const [ag, an] = order(a)
  const [bg, bn] = order(b)
  return ag! - bg! || an! - bn! || a.localeCompare(b)
}

/**
 * `Men Class 5 (45–49)`.
 *
 * Classes are five years wide, as ACE heads them: class 2 is 30–34, class 13 is
 * 85–89. Class 1 is everyone under 30, class 14 everyone from 90.
 */
export function groupLabel(key: string): string {
  const who = key.startsWith('F') ? 'Women' : 'Men'
  if (key.endsWith('Open')) return `${who} Open Class`
  const n = Number(key.slice(1))
  if (!Number.isInteger(n) || n < 1) return `${who} ${key}`
  const ages = n === 1 ? '18–29' : n >= 14 ? '90+' : `${20 + 5 * n}–${24 + 5 * n}`
  return `${who} Class ${n} (${ages})`
}

const points = (p: number | string | null) => (p === null ? '' : Number(p).toFixed(2))

/** Never left the gate. ACE leaves these racers out, and so do these pages. */
function neverStarted(r: PublicResult): boolean {
  return r.total_seconds === null && /^DNS/i.test(r.total_display ?? '') && (!r.run1 || /^DNS/i.test(r.run1))
}

/** A race's rows, grouped and ordered for display. Ties show `2(t)`, as ACE does. */
export function groupResults(rows: PublicResult[]): ResultGroup[] {
  const groups = new Map<string, PublicResult[]>()
  for (const r of rows) {
    if (neverStarted(r)) continue
    const k = groupKey(r)
    groups.set(k, [...(groups.get(k) ?? []), r])
  }
  const rankOf = (r: PublicResult) => (r.is_open_class ? r.open_rank : r.class_rank)

  return [...groups.keys()].sort(compareGroups).map((key) => {
    const members = groups.get(key)!
    const sharing = new Map<number, number>()
    for (const r of members) {
      const k = rankOf(r)
      if (k !== null) sharing.set(k, (sharing.get(k) ?? 0) + 1)
    }
    const lines = [...members]
      .sort(
        (a, b) =>
          (rankOf(a) ?? Infinity) - (rankOf(b) ?? Infinity) ||
          a.competitor_name.localeCompare(b.competitor_name)
      )
      .map((r): ResultLine => {
        const rank = rankOf(r)
        return {
          id: r.id,
          place: rank === null ? '–' : sharing.get(rank)! > 1 ? `${rank}(t)` : String(rank),
          name: r.competitor_name,
          ageClass: r.is_open_class && !r.age_class.endsWith('OP') ? r.age_class : null,
          run1: r.run1,
          run2: r.run2,
          total: r.total_display ?? '',
          racePoints: points(r.is_open_class ? r.open_race_points : r.race_points),
          classPoints: String((r.is_open_class ? r.open_class_points : r.class_points) ?? ''),
        }
      })
    return { key, label: groupLabel(key), lines }
  })
}

export type RaceState = 'official' | 'preliminary' | 'canceled' | 'awaiting' | 'upcoming'

/** What a race is on the season page. `awaiting`: it has happened, no results yet. */
export function raceState(race: { status: string; date: string }, today: string): RaceState {
  if (race.status === 'official' || race.status === 'preliminary' || race.status === 'canceled') {
    return race.status
  }
  return race.date <= today ? 'awaiting' : 'upcoming'
}

/** `Sat, Mar 7` from an ISO date, without a timezone moving it a day. */
export function shortDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })
}

/** The race name without the date it carries: `Bernard Cup GS (1 of 2)`. */
export function raceTitle(name: string): string {
  return name.replace(/ - [A-Z][a-z]+ \d{1,2}, \d{4}/, '')
}

/** `1`, `2(t)` → 1, 2, for ordering standings. */
export const standingRank = (r: string | null) => parseInt(r ?? '', 10) || 9999
