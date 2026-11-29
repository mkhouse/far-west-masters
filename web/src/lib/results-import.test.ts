import { describe, expect, it } from 'vitest'
import { parseLiveTiming } from '@fwm/results-engine/parseLiveTiming'
import { scorePreliminary } from '@fwm/results-engine/scorePreliminary'
import { WC_POINTS_SCALE } from '@fwm/results-engine/types'
import {
  importBlockers,
  decodeLiveTiming,
  liveTimingRaceUrl,
  matchPeople,
  previewFingerprint,
  summarise,
  toDatabaseRows,
  type ImportContext,
} from './results-import'

const TWO_RUNS =
  'hN=TEST GS|hT=Giant Slalom=Masters|hID=306870' +
  '|b=1|m=Hlubucek , Mark|s=M9|un=F1900005|r1=50.00=0|r2=50.00=0' +
  '|b=2|m=Nobody, Known|t=OP|s=M5|un=X9999999|r1=49.00=0|r2=49.00=0' +
  '|b=3|m=Gone, Before|s=M5|r1=DNS=2147483607|r2=DNS=2147483607'

/** Real shape of race 292833: run 1 uploaded, run 2 never was. */
const RUN_ONE_ONLY =
  'hN=TEST GS|hT=Giant Slalom=Masters|hID=292833' +
  '|b=1|m=Early, Al|s=M9|un=F1|r1=50.00=0|r2=DNS=2147483607'

const ctx = (raw: string, over: Partial<ImportContext['race']> = {}): ImportContext => {
  const parsed = parseLiveTiming(raw)
  return {
    race: { status: 'scheduled', run_count: 2, live_timing_id: Number(parsed.id), ...over },
    season: { rules_verified: true, points_scale: WC_POINTS_SCALE },
    parsed,
    problems: scorePreliminary(parsed, 1010, WC_POINTS_SCALE).problems,
  }
}

describe('importBlockers', () => {
  it('lets a complete race through', () => {
    expect(importBlockers(ctx(TWO_RUNS))).toEqual([])
  })

  it('refuses half a race — run 1 only on a two-run race (292833)', () => {
    expect(importBlockers(ctx(RUN_ONE_ONLY)).join(' ')).toMatch(/only has run 1/)
  })

  it('takes the same payload as a complete single-run race when the schedule says one run', () => {
    expect(importBlockers(ctx(RUN_ONE_ONLY, { run_count: 1 }))).toEqual([])
  })

  it('refuses when live-timing sent a different race than the id asked for', () => {
    expect(importBlockers(ctx(TWO_RUNS, { live_timing_id: 306871 })).join(' ')).toMatch(
      /sent race 306870, not 306871/
    )
  })

  it('refuses an official race', () => {
    expect(importBlockers(ctx(TWO_RUNS, { status: 'official' })).join(' ')).toMatch(/official/)
  })

  it('refuses when the season has no points scale — [] is not a scale', () => {
    const c = ctx(TWO_RUNS)
    c.season = { rules_verified: true, points_scale: [] }
    expect(importBlockers(c).join(' ')).toMatch(/scoring rules/)
    c.season = null
    expect(importBlockers(c).join(' ')).toMatch(/no active season/)
  })

  it('lists every reason at once, not just the first', () => {
    const c = ctx(RUN_ONE_ONLY, { status: 'official', live_timing_id: 1 })
    expect(importBlockers(c).length).toBeGreaterThanOrEqual(3)
  })
})

describe('matchPeople', () => {
  const rows = scorePreliminary(parseLiveTiming(TWO_RUNS), 1010, WC_POINTS_SCALE).rows

  it('matches on the USSA digits, not the name', () => {
    const matched = matchPeople(rows, [{ id: 'p-mark', usssa: 1900005 }])
    expect(matched.find((r) => r.competitorName === 'Hlubucek, Mark')!.personId).toBe('p-mark')
  })

  it('accepts a bigint read back as a string', () => {
    const matched = matchPeople(rows, [{ id: 'p-mark', usssa: '1900005' }])
    expect(matched[0]!.personId).toBe('p-mark')
  })

  it('keeps an unmatched racer, scored, with no person', () => {
    const matched = matchPeople(rows, [])
    const s = summarise(matched)
    expect(s.racers).toBe(3)
    expect(s.unmatched).toEqual(['Hlubucek, Mark', 'Nobody, Known', 'Gone, Before'])
    expect(s).toMatchObject({ finishers: 2, open: 1, didNotStart: 1 })
  })
})

describe('toDatabaseRows', () => {
  it('writes both results for an Open racer and the status as the total for a non-finisher', () => {
    const rows = toDatabaseRows(
      matchPeople(scorePreliminary(parseLiveTiming(TWO_RUNS), 1010, WC_POINTS_SCALE).rows, [])
    )
    const open = rows.find((r) => r.competitor_name === 'Nobody, Known')!
    expect(open).toMatchObject({ is_open_class: true, age_class: 'M5', open_rank: 1, class_rank: 1 })
    const dns = rows.find((r) => r.competitor_name === 'Gone, Before')!
    expect(dns).toMatchObject({ total_seconds: null, total_display: 'DNS', class_rank: null })
  })
})

describe('previewFingerprint', () => {
  const rowsOf = (raw: string) =>
    toDatabaseRows(matchPeople(scorePreliminary(parseLiveTiming(raw), 1010, WC_POINTS_SCALE).rows, []))

  it('ignores live-timing’s per-request timestamp', () => {
    // Real: two fetches of 306870 differed only in this leading field.
    const a = '1=0=795897666.57631=N=30|' + TWO_RUNS
    const b = '1=0=795897669.8411=N=30|' + TWO_RUNS
    expect(a).not.toBe(b)
    expect(previewFingerprint(rowsOf(a))).toBe(previewFingerprint(rowsOf(b)))
  })

  it('changes when a result does', () => {
    const corrected = TWO_RUNS.replace('r2=49.00', 'r2=49.50')
    expect(previewFingerprint(rowsOf(corrected))).not.toBe(previewFingerprint(rowsOf(TWO_RUNS)))
  })
})

it('fetches from the data endpoint, not the rendered page', () => {
  expect(liveTimingRaceUrl(306870)).toBe('https://www.live-timing.com/includes/aj_race.php?r=306870')
})

it('decodes live-timing as Latin-1, which is what it sends', () => {
  // "m=Müller, José" as live-timing's ISO-8859-1 bytes: ü is 0xFC, é is 0xE9.
  const bytes = Uint8Array.from([...'m=M'].map((c) => c.charCodeAt(0)).concat(
    [0xfc], [...'ller, Jos'].map((c) => c.charCodeAt(0)), [0xe9]
  ))
  expect(decodeLiveTiming(bytes.buffer)).toBe('m=Müller, José')
  // What res.text() would have stored instead.
  expect(new TextDecoder('utf-8').decode(bytes)).not.toBe('m=Müller, José')
})
