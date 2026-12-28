// Curves: what a band measures through the day (heart rate, oxygen, HRV, stress, skin temperature, steps), a point every
// few minutes. One row per person, device, metric and day; whoever writes them, nothing here knows which band it was
// (that is core/bands/). Shared by the server and the phone's standalone mode. docs/DATA_MODEL.md#curves.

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
  /** Of those steps' time, the minutes walking and the minutes running, from the bands that tell them apart. */
  walk_min: { min: 1, max: 60, step: 1, adds: true },
  run_min: { min: 1, max: 60, step: 1, adds: true },
} satisfies Record<string, MetricRule>
export type Metric = keyof typeof METRICS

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
    if (!b || c.n > b.n || (c.n === b.n && c.updatedAt > b.updatedAt)) best.set(k, c)
  }
  return [...best.values()].sort((a, b) => a.day.localeCompare(b.day) || a.metric.localeCompare(b.metric))
}

/**
 * Each day's steps with the band's: the higher of the band's own count and Health Connect's, never both added. Both miss
 * steps (the phone left on a table, the band left charging) and neither makes them up.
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
