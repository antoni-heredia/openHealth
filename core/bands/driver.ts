// What a band has to know how to do for openHealth to use it (docs/BANDS.md). A driver speaks one family's protocol over a
// link (core/bands/link.ts) and hands over what it reads in openHealth's own terms (core/curves.ts, core/sleep.ts): no
// other code knows which band it is. A new model of a family is a line in its driver's models; a new brand, one file here
// and its line in core/bands/index.ts.

import type { Metric, Point } from '../curves.ts'
import type { StageSpan } from '../sleep.ts'
import { dayOf } from '../measurements.ts'
import { zoneOffset } from '../gatt.ts'
import type { BandLink } from './link.ts'

export type What = Metric | 'sleep'

export interface BandModel {
  /** Its Bluetooth name: how it is recognised. */
  name: RegExp
  label: string
  reads: What[]
  /** How many alarms it keeps; 0, none (or it cannot vibrate). */
  alarms: number
  /** It can make itself noticed (vibrate, light up) to be found. */
  finds: boolean
}

export interface BandContext {
  now: number
  /** Where the phone is. */
  tz: string
  model: BandModel
  /** The last time openHealth set the band's clock, and to which zone; null the first time. */
  clock: { at: number; tz: string } | null
  /** Up to when each thing has been read already (epoch ms; 0, never). */
  since: (what: What) => number
}

export interface BandInfo { battery: number | null; charging: boolean; firmware: string | null }

export type BandData =
  | { kind: 'curve'; metric: Metric; points: Point[] }
  | { kind: 'sleep'; sleeps: { start: number; end: number; stages: StageSpan[] }[] }
  /** Everything the band had of it has been handed over. */
  | { kind: 'read'; what: What }

export interface BandAlarm {
  hour: number
  minute: number
  /** The days it rings: 0 Monday … 6 Sunday. At least one. */
  days: number[]
  on: boolean
}

export interface BandDriver {
  id: string
  models: BandModel[]
  /** The characteristics it listens to, subscribed to on connecting. A device without them is not one of these. */
  notify: string[]
  /** On every connection, before anything else: its clock, what it measures by itself. Only what is needed, each step on its own. */
  setup(link: BandLink, ctx: BandContext): Promise<BandInfo>
  /** What the band kept, piece by piece: each is saved before the next is asked for. */
  sync(link: BandLink, ctx: BandContext): AsyncGenerator<BandData>
  setAlarms?(link: BandLink, alarms: BandAlarm[]): Promise<void>
  find?(link: BandLink): Promise<void>
}

const DAY = 86400_000

/**
 * The band's clock into real time. Bands keep local times without saying where: a slot is "10:35 of today". That clock is
 * the one openHealth set the last time, and it does not move with the phone: after a flight, or the night the clocks
 * change, what was measured since then is still in the old hour. What is older than that is read as local time there.
 */
export function bandClock(ctx: Pick<BandContext, 'now' | 'tz' | 'clock'>) {
  const today = dayOf(ctx.now, ctx.tz)
  const kept = ctx.clock ? zoneOffset(ctx.clock.at, ctx.clock.tz) : 0
  const zone = ctx.clock?.tz ?? ctx.tz
  return {
    today,
    /** YYYY-MM-DD, [n] days before the band's today. */
    daysAgo(n: number): string {
      return new Date(Date.parse(today + 'T12:00:00Z') - n * DAY).toISOString().slice(0, 10)
    },
    /** What a clock on the wall says at [ms] where the phone is, as if it were UTC. */
    wall: (ms: number) => ms + zoneOffset(ms, ctx.tz),
    /** A minute of a day on the band (it may be negative: the evening before) as epoch ms. */
    at(day: string, minuteOfDay: number): number {
      const wall = Date.parse(day + 'T00:00:00Z') + minuteOfDay * 60_000
      if (ctx.clock && wall - kept >= ctx.clock.at) return wall - kept
      return wall - zoneOffset(wall - zoneOffset(wall, zone), zone)
    },
  }
}

/** How many days back to ask for, today included (0): from the day of the last read on, [max] at most. */
export function daysToRead(since: number, ctx: Pick<BandContext, 'now' | 'tz'>, max: number): number[] {
  const from = dayOf(since, ctx.tz)
  const out: number[] = []
  for (let n = 0; n <= max; n++) {
    out.push(n)
    if (new Date(Date.parse(dayOf(ctx.now, ctx.tz) + 'T12:00:00Z') - n * DAY).toISOString().slice(0, 10) <= from) break
  }
  return out
}
