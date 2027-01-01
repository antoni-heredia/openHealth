// Curves: what a band measures through the day (heart rate, oxygen, HRV, stress, skin temperature, steps), a point every
// few minutes. One row per person, device, metric and day; whoever writes them, nothing here knows which band it was
// (that is core/bands/). Shared by the server and the phone's standalone mode. docs/DATA_MODEL.md#curves.

import { zoneOffset } from './gatt.ts'
import { validZone } from './measurements.ts'

/** A minute since the epoch and the value then. For steps, the ones taken from that minute until the next point. */
export type Point = [minute: number, value: number]

interface MetricRule { min: number; max: number; step: number; /** Steps add up over the day; the rest are levels. */ adds?: true }

/** What each metric's real values look like; anything else a band says is dropped. */
export const METRICS = {
  hr: { min: 25, max: 250, step: 1 },
  spo2: { min: 50, max: 100, step: 0.1 },
  /** The lowest of the stretch, from bands that give a lowest and a highest instead of one value. */
  spo2_low: { min: 50, max: 100, step: 0.1 },
  hrv: { min: 1, max: 300, step: 1 },
  stress: { min: 1, max: 100, step: 1 },
  temp: { min: 20, max: 45, step: 0.1 },
  /** What a band without a cuff makes of the blood pressure, its two numbers at the same minutes. Never the monitor's readings. */
  bp_sys: { min: 50, max: 300, step: 1 },
  bp_dia: { min: 20, max: 200, step: 1 },
  steps: { min: 1, max: 30_000, step: 1, adds: true },
  /** What Health Connect counted (the phone, a watch), every STEP_MINUTES: apart from the band's, and put together by stepsTogether. */
  steps_hc: { min: 1, max: 30_000, step: 1, adds: true },
  /** Of those steps' time, the minutes walking and the minutes running, from the bands that tell them apart. */
  walk_min: { min: 1, max: 60, step: 1, adds: true },
  run_min: { min: 1, max: 60, step: 1, adds: true },
  /** The minutes the person had the phone app open: awake then, whatever a band thought (core/sleep.ts corrected). */
  awake: { min: 1, max: 1, step: 1 },
} satisfies Record<string, MetricRule>
export type Metric = keyof typeof METRICS

/** How often Health Connect is asked for the steps: as often as the band that counts them in most detail. */
export const STEP_MINUTES = 15

export const isMetric = (v: unknown): v is Metric => typeof v === 'string' && Object.hasOwn(METRICS, v)
const METRIC_NAME = /^[a-z][a-z0-9_]{0,23}$/

export interface CurveInput { device: string; metric: string; tz: string; points: Point[] }

/** What a day's curve says in five numbers, kept beside it so that a year's list reads no points. */
export interface CurveStats { n: number; min: number; max: number; avg: number; sum: number }

/** A device's curve of a day (YYYY-MM-DD where the person was). */
export interface Curve extends CurveStats { device: string; metric: string; day: string; tz: string; updatedAt: number; points?: Point[] }

const EARLIEST = Date.UTC(2010, 0, 1) / 60_000
export const MAX_POINTS = 5000

/**
 * A curve as sent (PUT /api/v1/curves), checked: its points in order, one per minute, those no body gives left out. A
 * metric this version does not know is kept as it comes: a newer phone app on an older server loses nothing.
 */
export function checkCurve(body: unknown, now = Date.now()): { ok: true; c: CurveInput } | { ok: false; problem: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, problem: 'a curve must be an object' }
  const b = body as Record<string, unknown>
  if (typeof b.device !== 'string' || !b.device.trim() || b.device.length > 80) return { ok: false, problem: 'device must be a short text' }
  if (typeof b.metric !== 'string' || !METRIC_NAME.test(b.metric)) return { ok: false, problem: 'metric must be a short lowercase name' }
  if (typeof b.tz !== 'string' || !validZone(b.tz)) return { ok: false, problem: 'tz must be an IANA time zone' }
  if (!Array.isArray(b.points) || b.points.length > MAX_POINTS) return { ok: false, problem: `points must be a list of up to ${MAX_POINTS}` }
  const rule: MetricRule = isMetric(b.metric) ? METRICS[b.metric] : { min: -1e6, max: 1e6, step: 0.01 }
  const latest = Math.floor(now / 60_000) + 10
  const byMinute = new Map<number, number>()
  for (const p of b.points) {
    if (!Array.isArray(p) || p.length !== 2 || !Number.isInteger(p[0]) || typeof p[1] !== 'number' || !Number.isFinite(p[1])) {
      return { ok: false, problem: 'a point is [minute since the epoch, value]' }
    }
    const [minute, value] = p as Point
    if (minute < EARLIEST || minute > latest || value < rule.min || value > rule.max) continue
    byMinute.set(minute, Number((Math.round(value / rule.step) * rule.step).toFixed(2)))
  }
  return { ok: true, c: { device: b.device.trim(), metric: b.metric, tz: b.tz, points: [...byMinute].sort((a, z) => a[0] - z[0]) } }
}

/** A function from an epoch time to its day in [tz]: dayOf (core/measurements.ts) for thousands of points. */
function dayFinder(tz: string): (ms: number) => string {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
  return ms => f.format(ms)
}

/** The points of each day in [tz], in order. */
export function byDay(points: Point[], tz: string): Map<string, Point[]> {
  const day = dayFinder(tz)
  const out = new Map<string, Point[]>()
  for (const p of points) {
    const d = day(p[0] * 60_000)
    const list = out.get(d)
    if (list) list.push(p); else out.set(d, [p])
  }
  return out
}

/**
 * A day read again on top of what there was: what comes now wins minute by minute (the quarter of an hour that was still
 * counting steps), and nothing that was there goes. Read twice, it is the same.
 *
 * A band keeps local times without a zone, so a day read in Madrid and again in London would come out an hour apart, each
 * point twice. When the zone changed, only what is later than what was there is added, and the day keeps its zone.
 */
export function mergeDay(old: { tz: string; points: Point[] } | null, next: { tz: string; points: Point[] }): { tz: string; points: Point[] } {
  if (!old || !old.points.length) return next
  const last = old.points[old.points.length - 1][0]
  const add = old.tz === next.tz ? next.points : next.points.filter(p => p[0] > last)
  const all = new Map(old.points)
  for (const [m, v] of add) all.set(m, v)
  return { tz: old.tz, points: [...all].sort((a, b) => a[0] - b[0]) }
}

/** What tells a curve from the rest of a person's: its metric, its day and its device (whose name may hold anything). */
export const curveKey = (c: { metric: string; day: string; device: string }) => `${c.metric}|${c.day}|${c.device}`

/**
 * A short text that is the same only for the same points (cyrb53): with it a device knows whether those it keeps are still
 * the server's, without reading them again (GET /api/v1/sync).
 */
export function pointsTag(points: Point[]): string {
  const s = JSON.stringify(points)
  let a = 0xdeadbeef, b = 0x41c6ce57
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36)
}

export function curveStats(points: Point[]): CurveStats {
  let min = Infinity; let max = -Infinity; let sum = 0
  for (const [, v] of points) { if (v < min) min = v; if (v > max) max = v; sum += v }
  const n = points.length
  return n ? { n, min, max, avg: Number((sum / n).toFixed(1)), sum: Number(sum.toFixed(1)) } : { n: 0, min: 0, max: 0, avg: 0, sum: 0 }
}

/**
 * One curve per metric and day: the device that has most of it that day (the one that was worn). Two devices are never
 * mixed nor added up. Answered in order of day.
 */
export function bestCurves<T extends Pick<Curve, 'metric' | 'day' | 'device' | 'n' | 'updatedAt'>>(list: T[]): T[] {
  const best = new Map<string, T>()
  for (const c of list) {
    const k = c.metric + '|' + c.day
    const b = best.get(k)
    // The name settles a tie, so that the phone and the server choose the same one
    if (!b || c.n > b.n || (c.n === b.n && (c.updatedAt > b.updatedAt || (c.updatedAt === b.updatedAt && c.device < b.device)))) best.set(k, c)
  }
  return [...best.values()].sort((a, b) => a.day.localeCompare(b.day) || a.metric.localeCompare(b.metric))
}

type Counted = Pick<Curve, 'tz'> & { points: Point[] }
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)
/** The minute of the hour, on a clock there (India's is half an hour off UTC's). */
const minuteOf = (c: Counted) => { const off = (zoneOffset(c.points[0][0] * 60_000, c.tz) / 60_000) % 60; return (m: number, every: number) => (m + off) % every }
/** How many minutes each count of a band is for, by the minutes it tells them at: an hour, or a part of it. */
export function stretchOf(c: Counted): number {
  const of = minuteOf(c)
  return c.points.reduce((g, [m]) => gcd(g, of(m, 60)), 60)
}

/**
 * A day's steps, the band's and Health Connect's together: of each stretch, the higher of the two, never both added. They are
 * the same steps, and each misses some (the phone left on a table, the band left charging).
 *
 * The stretch is the shortest that both tell: the quarters of an hour Health Connect is read by (STEP_MINUTES), or the whole
 * hour with a band that counts by the hour. With less, two clocks a little apart would count the same steps twice.
 */
export function stepsTogether(band: Counted | null, hc: Counted | null): Point[] {
  let every = STEP_MINUTES
  if (band?.points.length) {
    const told = stretchOf(band)
    every = (STEP_MINUTES * told) / gcd(STEP_MINUTES, told)
  }
  const best = new Map<number, number>()
  for (const c of [band, hc]) {
    if (!c?.points.length) continue
    const of = minuteOf(c), mine = new Map<number, number>()
    for (const [m, n] of c.points) { const from = m - of(m, every); mine.set(from, (mine.get(from) ?? 0) + n) }
    for (const [from, n] of mine) best.set(from, Math.max(best.get(from) ?? 0, n))
  }
  return [...best].sort((a, b) => a[0] - b[0])
}

/** The steps of each day, from its curves of steps and steps_hc: the band's (of two, the one with more) together with Health Connect's. */
export function stepsOfDays<T extends Pick<Curve, 'metric' | 'day' | 'tz' | 'sum'>>(curves: T[], points: (c: T) => Point[]): { day: string; steps: number }[] {
  const days = new Map<string, { band?: T; hc?: T }>()
  for (const c of curves) {
    const of = days.get(c.day) ?? {}, k = c.metric === 'steps_hc' ? 'hc' : 'band'
    if (!of[k] || c.sum > of[k].sum) of[k] = c
    days.set(c.day, of)
  }
  return [...days].map(([day, { band, hc }]) => ({
    day, steps: band && hc ? stepsTogether({ tz: band.tz, points: points(band) }, { tz: hc.tz, points: points(hc) }).reduce((n, p) => n + p[1], 0) : Math.round((band ?? hc)!.sum),
  }))
}

/**
 * Each day's steps with those counted through the day (stepsOfDays), when they are more than what Health Connect says of the
 * whole day: of days from before it was read by stretches, that is all there is.
 */
export function withBandSteps<T extends { day: string; steps: number | null; activeKcal: number | null; totalKcal?: number | null }>(
  days: T[], band: { day: string; steps: number }[],
): (T | { day: string; steps: number; activeKcal: null; totalKcal: null })[] {
  const more = new Map(band.map(b => [b.day, b.steps]))
  const out: (T | { day: string; steps: number; activeKcal: null; totalKcal: null })[] = days.map(d => {
    const b = more.get(d.day)
    more.delete(d.day)
    return b !== undefined && b > (d.steps ?? 0) ? { ...d, steps: b } : d
  })
  for (const [day, steps] of more) if (steps > 0) out.push({ day, steps, activeKcal: null, totalKcal: null })
  return out.sort((a, b) => a.day.localeCompare(b.day))
}
