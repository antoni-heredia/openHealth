// A day's energy: active and total kilocalories. Health Connect's own numbers when an app saved them (a watch adds up
// basal + active); otherwise an estimate, total = basal × the day's activity without exercise + the day's sessions.
// Shared by the server and the phone's standalone mode. docs/HEALTH.md#energy.

import { ageOn } from './health.ts'
import { dayOf, type Measurement, type WeightValue } from './measurements.ts'
import type { ProfileFields } from './profile.ts'

/**
 * How much a day moves without counting exercise (that comes from the sessions), as a physical activity level: total
 * energy over basal, thermic effect of food included. FAO/WHO/UNU, Human energy requirements (2004): a sedentary
 * lifestyle 1.40–1.69, active 1.70–1.99, vigorous 2.00–2.40; the low end of each, as those ranges already hold some
 * leisure-time activity.
 */
export const ACTIVITY_LEVELS = ['sedentary', 'light', 'active', 'heavy'] as const
export type ActivityLevel = (typeof ACTIVITY_LEVELS)[number]
export const ACTIVITY_FACTORS: Record<ActivityLevel, number> = { sedentary: 1.4, light: 1.55, active: 1.7, heavy: 1.9 }
export const isActivityLevel = (v: unknown): v is ActivityLevel => ACTIVITY_LEVELS.includes(v as ActivityLevel)

/** Without an answer: the most common day, sitting. */
export const DEFAULT_LEVEL: ActivityLevel = 'sedentary'

/** lean: from the lean mass of the last 4 weeks' weigh-ins; scale: a weigh-in's own; formula: Mifflin–St Jeor. */
export interface Bmr { kcal: number; source: 'lean' | 'scale' | 'formula' }

/** Mifflin–St Jeor (1990): 10·kg + 6.25·cm − 5·age + 5 (men) or − 161 (women). */
export function mifflin(kg: number, heightCm: number, age: number, sex: 'f' | 'm'): number {
  return 10 * kg + 6.25 * heightCm - 5 * age + (sex === 'm' ? 5 : -161)
}

const DAY = 86400_000

/** Katch–McArdle (1996): 370 + 21.6 × fat-free mass in kg. */
export const katchMcArdle = (ffmKg: number) => 370 + 21.6 * ffmKg

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }

/** How far back the lean mass is looked at: a few weeks of weigh-ins, so one day's water does not move the basal. */
export const LEAN_DAYS = 28

/**
 * The basal metabolism on a day, from the person's own lean mass when the scale gives it: Katch–McArdle on the median
 * lean mass of the weigh-ins with a body composition in the 4 weeks before (the impedance swings with the body's water:
 * one weigh-in can be 150 kcal off, the median of a few is not). Without those, a weigh-in's own basal within 90 days;
 * otherwise Mifflin–St Jeor from the latest weight then and the profile. [weighIns]: sorted by time.
 */
export function bmrOn(dayEnd: number, weighIns: Measurement[], profile: ProfileFields | null): Bmr | null {
  let last: Measurement | undefined
  let withBmr: Measurement | undefined
  const lean: number[] = []
  for (const m of weighIns) {
    if (m.at > dayEnd) break
    last = m
    const v = m.value as WeightValue
    if (v.fatPct !== undefined && dayEnd - m.at <= LEAN_DAYS * DAY) lean.push(v.kg * (1 - v.fatPct / 100))
    if (v.bmrKcal !== undefined) withBmr = m
  }
  if (lean.length) return { kcal: Math.round(katchMcArdle(median(lean))), source: 'lean' }
  if (withBmr && dayEnd - withBmr.at <= 90 * DAY) return { kcal: (withBmr.value as WeightValue).bmrKcal!, source: 'scale' }
  const w = last ?? weighIns[0]
  const age = ageOn(profile?.birthDate ?? null, new Date(dayEnd))
  if (!w || !profile?.heightCm || !profile.sex || age === null) return null
  return { kcal: Math.round(mifflin((w.value as WeightValue).kg, profile.heightCm, age, profile.sex)), source: 'formula' }
}

export interface DayEnergy {
  day: string
  steps: number | null
  /** Health Connect's, or the day's sessions when it has none. */
  activeKcal: number | null
  totalKcal: number | null
  /** The total is openHealth's estimate, not an app's. */
  totalEstimated: boolean
  bmrKcal: number | null
}

/**
 * The days with their energy. [stored]: what Health Connect added up per day; [sessionKcal]: each day's sessions' active
 * kcal; [endOf]: a day's last millisecond (for the basal then); [today] and [doneToday] (0–1, how much of today has
 * gone): today's estimate is so far, as Health Connect's is.
 */
export function energyDays(
  stored: { day: string; steps: number | null; activeKcal: number | null; totalKcal?: number | null }[],
  sessionKcal: Map<string, number>,
  opts: { weighIns: Measurement[]; profile: ProfileFields | null; endOf: (day: string) => number; today: string; doneToday: number },
): DayEnergy[] {
  const factor = ACTIVITY_FACTORS[opts.profile?.activityLevel ?? DEFAULT_LEVEL]
  const days = new Map(stored.map(d => [d.day, d]))
  for (const day of sessionKcal.keys()) if (!days.has(day)) days.set(day, { day, steps: null, activeKcal: null, totalKcal: null })
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day)).map(d => {
    const bmr = bmrOn(opts.endOf(d.day), opts.weighIns, opts.profile)
    const exercise = sessionKcal.get(d.day) ?? 0
    const share = d.day === opts.today ? Math.min(1, Math.max(0, opts.doneToday)) : 1
    const hcTotal = d.totalKcal ?? null
    const estimate = bmr ? Math.round(bmr.kcal * factor * share + exercise) : null
    return {
      day: d.day,
      steps: d.steps,
      activeKcal: d.activeKcal ?? (exercise ? Math.round(exercise) : null),
      totalKcal: hcTotal ?? estimate,
      totalEstimated: hcTotal === null && estimate !== null,
      bmrKcal: bmr?.kcal ?? null,
    }
  })
}

/** How much of the day has gone where the person is (0–1). */
export function dayDone(now: number, tz: string): number {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(now).map(x => [x.type, x.value]))
    return (Number(p.hour) * 60 + Number(p.minute)) / 1440
  } catch {
    return new Date(now).getUTCHours() / 24
  }
}

/** energyDays from what the routes have: the stored days, the sessions, the weigh-ins and the profile, in [tz]. */
export function energyFor(
  stored: { day: string; steps: number | null; activeKcal: number | null; totalKcal?: number | null }[],
  sessions: { start: number; tz: string | null; kcal: number | null }[],
  weighIns: Measurement[],
  profile: ProfileFields | null,
  tz: string,
  now: number,
  range?: { from: string; to: string },
): DayEnergy[] {
  const kcal = new Map<string, number>()
  for (const s of sessions) {
    if (!s.kcal) continue
    const d = dayOf(s.start, s.tz || tz)
    if (range && (d < range.from || d > range.to)) continue
    kcal.set(d, (kcal.get(d) ?? 0) + s.kcal)
  }
  const weights = weighIns.filter(m => m.type === 'weight').sort((a, b) => a.at - b.at)
  return energyDays(stored, kcal, {
    weighIns: weights, profile, today: dayOf(now, tz), doneToday: dayDone(now, tz),
    // The basal then: a day's end, near enough whatever the zone
    endOf: day => Date.parse(day + 'T23:59:59Z'),
  })
}
