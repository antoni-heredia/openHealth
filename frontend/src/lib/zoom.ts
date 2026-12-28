// The sums of looking closer at a chart: which part of it shows, as shares of the whole (0 its beginning, 1 its end), and
// the dates or hours to write under that part. The fingers are in lib/useZoom.ts.

export type Part = readonly [from: number, to: number]
export const WHOLE: Part = [0, 1]
export const isWhole = (p: Part) => p[1] - p[0] > 0.999

const between = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** [span] of the whole beginning at [from], no less than [least] and never past its ends. */
export function part(from: number, span: number, least: number): Part {
  const s = between(span, Math.min(1, least), 1)
  const a = between(from, 0, 1 - s)
  return [a, a + s]
}

/** Where two fingers are: the middle, as a share of the plot's width, and how far apart, in any unit. */
export interface Fingers { mid: number; apart: number }

/** What was between the fingers follows them: as they part it grows, and it goes where they go. */
export function pinch(p: Part, was: Fingers, now: Fingers, least: number): Part {
  const span = p[1] - p[0]
  const next = between(span * (was.apart / Math.max(1e-6, now.apart)), Math.min(1, least), 1)
  return part(p[0] + was.mid * span - now.mid * next, next, least)
}

/** Dragged [by] a share of the plot's width: to the right, towards the past. */
export const drag = (p: Part, by: number): Part => { const span = p[1] - p[0]; return part(p[0] - by * span, span, span) }

/** [times] closer, with what is at [at] of the plot staying where it is. */
export function closer(p: Part, at: number, times: number, least: number): Part {
  return pinch(p, { mid: at, apart: 1 }, { mid: at, apart: times }, least)
}

const MINUTE = 60_000, DAY = 86400_000
const MINUTES = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720]
const DAYS = [1, 2, 3, 7, 14, 30, 61, 91, 182, 365]

/** Hours on the clock between two times, as many as fit in [most]. [ahead]: the zone's offset at a time, in ms. */
export function hourTicks(from: number, to: number, most: number, ahead: (ms: number) => number): number[] {
  const step = (MINUTES.find(m => (to - from) / (m * MINUTE) <= most) ?? MINUTES[MINUTES.length - 1]) * MINUTE
  const out: number[] = []
  for (let wall = Math.ceil((from + ahead(from)) / step) * step; ; wall += step) {
    const ms = wall - ahead(wall - ahead(wall))
    if (ms > to) return out
    // The hour that does not exist, the night the clocks go forward, falls on another
    if (ms >= from && ms !== out[out.length - 1]) out.push(ms)
  }
}

/** The middays of days between two times, as many as fit in [most]; the same days while it is dragged. */
export function dayTicks(from: number, to: number, most: number, ahead: (ms: number) => number): number[] {
  const step = DAYS.find(d => (to - from) / (d * DAY) <= most) ?? DAYS[DAYS.length - 1]
  const out: number[] = []
  for (let day = Math.floor((from + ahead(from)) / DAY); ; day++) {
    const wall = (day + 0.5) * DAY
    const ms = wall - ahead(wall - ahead(wall))
    if (ms > to) return out
    if (ms >= from && day % step === 0) out.push(ms)
  }
}
