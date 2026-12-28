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
  /** What it measures there and then when asked to, and the seconds each takes; left out, nothing. */
  measures?: Partial<Record<Metric, number>>
  /** What it measures by itself through the day and can be told not to; left out, nothing. */
  byItself?: Metric[]
  /** What it can warn of by vibrating; left out, nothing. */
  warns?: Warning[]
}

/** The band's clock, set by openHealth to the local time of [tz] at [at]. */
export interface BandClock { at: number; tz: string }

export interface BandContext {
  now: number
  /** Where the phone is. */
  tz: string
  model: BandModel
  /** The times openHealth has set the band's clock lately, and to which zone, oldest first. */
  clocks: BandClock[]
  /** Up to when each thing has been read already (epoch ms; 0, never). */
  since: (what: What) => number
  /** What the person does not want measured by itself, of the model's byItself. */
  off: Metric[]
  /** What the person wants to be warned of; left out, nothing. */
  warnings?: BandWarnings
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

/** What a band warns of by vibrating, without the phone. Each keeps its figures while it is off. */
export interface BandWarnings {
  /** Not having moved for so many minutes, between two times of the day (in minutes from midnight). */
  still: { on: boolean; every: number; from: number; to: number }
  /** A heart rate above, or below, a figure the person sets. */
  high: { on: boolean; bpm: number }
  low: { on: boolean; bpm: number }
}
export type Warning = keyof BandWarnings
/** Where each begins, off (docs/HEALTH.md#a-bands-readings), and how far it goes. */
export const WARNINGS: BandWarnings = { still: { on: false, every: 60, from: 9 * 60, to: 21 * 60 }, high: { on: false, bpm: 120 }, low: { on: false, bpm: 40 } }
export const WARNING_LIMITS: Record<Exclude<Warning, 'still'>, [least: number, most: number]> = { high: [90, 200], low: [30, 60] }

export interface BandDriver {
  id: string
  /** Its maker's app: what people know its way of talking by. */
  app: string
  models: BandModel[]
  /** The characteristics it listens to, subscribed to on connecting. A device without them is not one of these. */
  notify: string[]
  /** Does it speak this? Any answer will do. Asked first of all, on every connection. */
  answers(link: BandLink): Promise<boolean>
  /** How long after measuring something the band may still not hand it over: that far back is read again. An hour, left out. */
  late?: number
  /** On every connection, before asking for what it kept: its clock, what it measures by itself. Only what is needed, each step on its own. */
  setup(link: BandLink, ctx: BandContext): Promise<BandInfo>
  /** What it measures by itself, all but what is [off]: setup does it too. Answers those the band did not confirm. */
  automatic?(link: BandLink, ctx: Pick<BandContext, 'model' | 'off'>): Promise<Metric[]>
  /** What the band kept, piece by piece: each is saved before the next is asked for. */
  sync(link: BandLink, ctx: BandContext): AsyncGenerator<BandData>
  setAlarms?(link: BandLink, alarms: BandAlarm[]): Promise<void>
  find?(link: BandLink): Promise<void>
  /** What it warns of, all of it at once: setup keeps it too. Throws when the band does not confirm it. */
  setWarnings?(link: BandLink, warnings: BandWarnings): Promise<void>
  /**
   * Measures [metric] now, telling each value as it comes (many bands, only one at the end), until it is over or [stop].
   * Blood pressure (bp_sys) comes with its lower number, bp_dia.
   * It leaves the band measuring by itself what it did: all but what is [off].
   */
  measure?(link: BandLink, metric: Metric, heard: (value: number, dia?: number) => void, stop: AbortSignal, off?: Metric[]): Promise<void>
}

const DAY = 86400_000

/**
 * The band's clock into real time. Bands keep local times without saying where: a slot is "10:35 of today". That clock is
 * the one openHealth set the last time, and it does not move with the phone: after a flight, or the night the clocks
 * change, what was measured until the next setting is still in the old hour. So each slot goes by the last setting it can
 * belong to: after it was made, and not in the future. What is older than all of them is read as local time.
 */
export function bandClock(ctx: Pick<BandContext, 'now' | 'tz' | 'clocks'>) {
  const today = dayOf(ctx.now, ctx.tz)
  const set = ctx.clocks.map(c => ({ at: c.at, ahead: zoneOffset(c.at, c.tz) })).reverse()
  const zone = ctx.clocks[0]?.tz ?? ctx.tz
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
      for (const c of set) if (wall - c.ahead >= c.at && wall - c.ahead <= ctx.now) return wall - c.ahead
      return wall - zoneOffset(wall - zoneOffset(wall, zone), zone)
    },
  }
}

/** The settings of the clock to remember, with the one made now: those of the band's memory (a week and a bit) and one before. */
export function keepClocks(clocks: BandClock[], now: BandClock): BandClock[] {
  const last = clocks[clocks.length - 1]
  // The same hour as the last one: nothing the band keeps changes
  if (last && zoneOffset(last.at, last.tz) === zoneOffset(now.at, now.tz) && last.tz === now.tz) return clocks
  const all = [...clocks, now]
  const from = all.findLastIndex(c => c.at < now.at - 9 * DAY)
  return all.slice(Math.max(0, from))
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
