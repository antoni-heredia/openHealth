// The rings of Activity (docs/HEALTH.md#rings): moving (active energy), cardio points and steps, each against its goal.
// Cardio points as the WHO counts activity: a minute of moderate activity is one, a minute of vigorous two, 150 a week.
// Worked out from what there is, hour by hour, without counting the same minutes twice. Shared by the server and the phone.

import type { Point } from './curves.ts'
import type { Session, Sport } from './sessions.ts'

/** What the person aims at; move null: the median of their last four weeks (as they already do), rounded. */
export interface ActivityGoals { move: number | null; points: number; steps: number }
export const DEFAULT_GOALS: ActivityGoals = { move: null, points: 150, steps: 8000 }

export function isActivityGoals(v: unknown): v is ActivityGoals {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false
  const g = v as Record<string, unknown>
  const whole = (x: unknown, min: number, max: number) => Number.isInteger(x) && (x as number) >= min && (x as number) <= max
  return Object.keys(g).every(k => ['move', 'points', 'steps'].includes(k))
    && (g.move === null || whole(g.move, 50, 5000)) && whole(g.points, 10, 2000) && whole(g.steps, 500, 100_000)
}

/** The move goal when the person set none: the median active energy of the last 28 finished days, to 50 kcal. */
export function moveGoal(goals: ActivityGoals, activeKcal: (number | null)[]): number {
  if (goals.move !== null) return goals.move
  const v = activeKcal.filter((x): x is number => x !== null && x > 0).sort((a, b) => a - b)
  if (v.length < 7) return 400
  const mid = v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2
  return Math.max(100, Math.round(mid / 50) * 50)
}

/**
 * Points a minute of each sport, by what it is (the Compendium of Physical Activities: moderate 3 to 6 METs, vigorous
 * over 6). A walk counts at 4.5 km/h or more, the pace of a hundred steps a minute; yoga and stretching do not.
 */
const SPORT_POINTS: Record<Sport, 0 | 1 | 2> = {
  run: 2, hiit: 2, row: 2, swim: 2, ride: 1, strength: 1, walk: 1, hike: 1, ski: 1, snowboard: 1, yoga: 0, other: 1,
}
const BRISK_KMH = 4.5
/** Steps a minute from which walking is moderate. */
export const BRISK_CADENCE = 100

/** Sports whose own pace says how hard they were; in the rest (the gym, a ride, a ski day) a band's pulse says it. */
const PACED = new Set<Sport>(['run', 'hiit', 'row', 'swim', 'walk'])

/** The heart rate's share of the reserve (Karvonen): 40 % and over moderate, 60 % and over vigorous (ACSM). */
export function byPulse(hr: number, age: number | null, resting: number): 0 | 1 | 2 {
  if (age === null) return 0
  const reserve = (hr - resting) / (220 - age - resting)
  return reserve >= 0.6 ? 2 : reserve >= 0.4 ? 1 : 0
}

export function sessionPoints(s: Pick<Session, 'sport' | 'start' | 'end' | 'distanceM' | 'hrAvg'>, age: number | null, resting = 60): 0 | 1 | 2 {
  let p = SPORT_POINTS[s.sport]
  if (s.sport === 'walk' && s.distanceM) {
    const kmh = s.distanceM / 1000 / ((s.end - s.start) / 3600_000)
    if (kmh < BRISK_KMH) p = 0
  }
  // The pulse can say it was harder than the sport alone does, never easier
  if (s.hrAvg) p = Math.max(p, byPulse(s.hrAvg, age, resting)) as 0 | 1 | 2
  return p
}

/** The resting pulse: the lowest a band saw (its fifth percentile, asleep included); without one, 60. */
export function restingOf(hr: Point[] = []): number {
  if (hr.length < 100) return 60
  const v = hr.map(p => p[1]).sort((a, b) => a - b)
  return Math.min(90, Math.max(40, v[Math.floor(v.length * 0.05)]))
}

export interface PointsInput {
  sessions: Pick<Session, 'sport' | 'start' | 'end' | 'distanceM' | 'hrAvg'>[]
  /** A band's pulse: in a session not counted by its pace, its readings say how hard each of its minutes was. */
  hr?: Point[]
  /** A band's steps (each point: the steps from that minute to the next point), walking and running minutes of each hour. */
  steps?: Point[]
  walkMin?: Point[]
  runMin?: Point[]
  /** Health Connect's steps, every quarter of an hour. */
  stepsHc?: Point[]
  age: number | null
}

const HOUR = 60

/**
 * The points of each hour (the minute it begins, since the epoch). Each source gives its own, and the hour takes the most
 * of them: the same walk in a session, on the band and in Health Connect counts once.
 *  - a session: its points a minute for each of its minutes in the hour; in the gym and the like, with a band's pulse
 *    of it (two readings or more), each minute by the reading nearest it (lifting is mostly resting between sets);
 *  - the band: two a minute running, one a minute walking when that hour's pace was brisk (its steps over its minutes);
 *  - Health Connect: a quarter of an hour with a brisk pace all through (1500 steps or more) is fifteen moderate minutes.
 */
export function hourPoints(x: PointsInput): Map<number, number> {
  const out = new Map<number, number>()
  const each = new Map<number, number>()
  const add = (hour: number, n: number) => each.set(hour, (each.get(hour) ?? 0) + n)
  const take = () => { for (const [h, n] of each) out.set(h, Math.max(out.get(h) ?? 0, Math.min(n, 2 * HOUR))); each.clear() }

  // Minute by minute: two sessions at once (the same walk from two apps) are its minutes once, at the harder one's points
  const minutes = new Map<number, number>()
  const resting = restingOf(x.hr)
  const hr = [...(x.hr ?? [])].sort((a, b) => a[0] - b[0])
  for (const s of x.sessions) {
    const [from, to] = [Math.ceil(s.start / 60_000), Math.floor(s.end / 60_000)]
    const read = PACED.has(s.sport) || x.age === null ? [] : hr.filter(([m]) => m >= from - 5 && m <= to + 5)
    const p = sessionPoints(s, x.age, resting)
    let i = 0
    for (let m = from; m < to; m++) {
      let q: number = p
      if (read.length >= 2) {
        while (i + 1 < read.length && Math.abs(read[i + 1][0] - m) <= Math.abs(read[i][0] - m)) i++
        q = byPulse(read[i][1], x.age, resting)
      }
      if (q) minutes.set(m, Math.max(minutes.get(m) ?? 0, q))
    }
  }
  for (const [m, p] of minutes) add(m - (m % HOUR), p)
  take()

  const byHour = (points: Point[] = []) => {
    const m = new Map<number, number>()
    for (const [minute, v] of points) { const h = minute - (minute % HOUR); m.set(h, (m.get(h) ?? 0) + v) }
    return m
  }
  const walk = byHour(x.walkMin), run = byHour(x.runMin), steps = byHour(x.steps)
  for (const h of new Set([...walk.keys(), ...run.keys()])) {
    const w = walk.get(h) ?? 0, r = run.get(h) ?? 0
    const pace = w + r ? (steps.get(h) ?? 0) / (w + r) : 0
    add(h, 2 * r + (pace >= BRISK_CADENCE ? w : 0))
  }
  take()

  for (const [minute, v] of x.stepsHc ?? []) if (v >= 15 * BRISK_CADENCE) add(minute - (minute % HOUR), 15)
  take()
  return out
}

/** The points of each day (YYYY-MM-DD where the person was), from the hours'. */
export function dayPoints(hours: Map<number, number>, dayOf: (ms: number) => string): Map<string, number> {
  const out = new Map<string, number>()
  for (const [h, n] of hours) { const d = dayOf(h * 60_000); out.set(d, (out.get(d) ?? 0) + n) }
  return out
}

/** A day's rings: each value and its goal; the points' goal is the week's shared over its days. */
export interface DayRings { day: string; move: [number | null, number]; points: [number, number]; steps: [number | null, number] }

export function dayRings(day: string, d: { activeKcal: number | null; steps: number | null } | undefined, points: number, goals: ActivityGoals, move: number): DayRings {
  return { day, move: [d?.activeKcal ?? null, move], points: [points, Math.round(goals.points / 7)], steps: [d?.steps ?? null, goals.steps] }
}

/** How far round a ring goes: past the goal it goes round again (up to twice), as on a watch. */
export const ringPart = ([v, goal]: [number | null, number]) => (v === null || goal <= 0 ? 0 : Math.min(2, v / goal))
