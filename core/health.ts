// What the readings mean: blood-pressure categories, the weight trend, BMI, the age. The same on the server and on the
// phone. Every threshold and formula is written down in docs/HEALTH.md with its source. Not medical advice.

import { dayOf, hourOf, type BpValue, type Measurement, type WeightValue } from './measurements.ts'

// ---------- Blood pressure ----------

/** ESH 2023 categories of a reading (mmHg), lowest to highest. */
export const BP_CATEGORIES = ['optimal', 'normal', 'high-normal', 'grade-1', 'grade-2', 'grade-3'] as const
export type BpCategory = (typeof BP_CATEGORIES)[number]

const SYS_FROM = [0, 120, 130, 140, 160, 180]
const DIA_FROM = [0, 80, 85, 90, 100, 110]

const level = (v: number, from: number[]) => from.reduce((n, f, i) => (v >= f ? i : n), 0)

/**
 * The category of one reading: the higher of the systolic and diastolic levels (ESH 2023). Isolated systolic
 * hypertension (systolic 140 or more with diastolic under 90) is flagged as well.
 */
export function bpCategory(sys: number, dia: number): { category: BpCategory; isolatedSystolic: boolean } {
  return {
    category: BP_CATEGORIES[Math.max(level(sys, SYS_FROM), level(dia, DIA_FROM))],
    isolatedSystolic: sys >= 140 && dia < 90,
  }
}

/** Home readings (ESH): an average of 135/85 or more counts as high, whatever each reading's category. */
export const HOME_LIMIT = { sys: 135, dia: 85 }

export interface BpAverage { sys: number; dia: number; pulse: number | null; n: number; days: number; morning: number; evening: number; high: boolean }

/**
 * The average of the readings from [from] on (ESH home protocol: morning and evening for 7 days, the first day left
 * out when there are more). Null without readings.
 */
export function bpAverage(readings: Measurement[], from: number): BpAverage | null {
  let list = readings.filter(m => m.type === 'bp' && m.at >= from)
  if (!list.length) return null
  const days = [...new Set(list.map(m => dayOf(m.at, m.tz)))].sort()
  if (days.length >= 4) list = list.filter(m => dayOf(m.at, m.tz) !== days[0])
  const v = list.map(m => m.value as BpValue)
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
  const pulses = v.map(x => x.pulse).filter((p): p is number => typeof p === 'number')
  const sys = Math.round(mean(v.map(x => x.sys)))
  const dia = Math.round(mean(v.map(x => x.dia)))
  const hours = list.map(m => hourOf(m.at, m.tz))
  return {
    sys, dia, pulse: pulses.length ? Math.round(mean(pulses)) : null, n: list.length,
    days: new Set(list.map(m => dayOf(m.at, m.tz))).size,
    morning: hours.filter(h => h >= 4 && h < 12).length, evening: hours.filter(h => h >= 17 || h < 4).length,
    high: sys >= HOME_LIMIT.sys || dia >= HOME_LIMIT.dia,
  }
}

// ---------- Weight ----------

export interface WeightDay { day: string; kg: number; trend: number; slope: number }

/** One value per day with its trend: see trendDays. */
export interface TrendDay { day: string; value: number; trend: number; /** Units per day the trend moves now. */ slope: number }

/**
 * One point per day (the mean of that day's values) with the trend: Holt's double exponential smoothing on the calendar (docs/HEALTH.md#weight). It follows the level and how fast it moves, so a steady loss is not
 * trailed by days of lag as a plain average is, and water or a big dinner barely move it. Each day lets a tenth of the
 * surprise into the level and a twentieth into the slope; a gap between readings counts its days, the slope carries the
 * level over two weeks of it at most and fades after them (0.9 a day), so weeks without a reading neither freeze the
 * trend nor fling it. [pick] answers the number of a
 * reading, or null to skip it.
 */
export function trendDays(readings: Measurement[], pick: (m: Measurement) => number | null | undefined): TrendDay[] {
  const byDay = new Map<string, number[]>()
  for (const m of readings) {
    const v = pick(m)
    if (v === null || v === undefined) continue
    const d = dayOf(m.at, m.tz)
    const list = byDay.get(d) ?? []
    list.push(v)
    byDay.set(d, list)
  }
  const out: TrendDay[] = []
  let level = 0
  let slope = 0
  let prev = 0
  let started = false
  for (const day of [...byDay.keys()].sort()) {
    const list = byDay.get(day)!
    const value = list.reduce((a, b) => a + b, 0) / list.length
    const t = Date.parse(day + 'T12:00:00Z') / 86400_000
    if (!started) {
      level = value
      started = true
    } else {
      const dt = Math.max(1, Math.round(t - prev))
      // The slope carries the level over at most two weeks of gap, and fades after them
      const forecast: number = level + slope * Math.min(dt, REACH)
      const kept = slope * FADE ** Math.max(0, dt - REACH)
      const a = 1 - (1 - ALPHA) ** dt
      const b = 1 - (1 - BETA) ** dt
      const next: number = forecast + a * (value - forecast)
      slope = kept + b * ((next - level) / dt - kept)
      level = next
    }
    prev = t
    out.push({ day, value: Number(value.toFixed(2)), trend: Number(level.toFixed(2)), slope })
  }
  return out
}

const ALPHA = 0.1
const BETA = 0.05
const REACH = 14
const FADE = 0.9

export function weightDays(readings: Measurement[]): WeightDay[] {
  return trendDays(readings, m => (m.type === 'weight' ? (m.value as WeightValue).kg : null))
    .map(d => ({ day: d.day, kg: d.value, trend: d.trend, slope: d.slope }))
}

// ---------- Body composition ----------

/** What a body-composition reading is made of, in kilograms (the bar on the Weight screen). Null without fat. */
export function massSplit(v: WeightValue): { fatKg: number; boneKg: number; restKg: number } | null {
  if (v.fatPct === undefined) return null
  const fatKg = (v.kg * v.fatPct) / 100
  const boneKg = v.boneKg ?? 0
  return { fatKg: Number(fatKg.toFixed(2)), boneKg, restKg: Number(Math.max(0, v.kg - fatKg - boneKg).toFixed(2)) }
}

export type Level = 'low' | 'healthy' | 'high' | 'very-high'

/**
 * Body-fat ranges by sex and age for adults (Gallagher et al. 2000, the cut-offs that match BMI 18.5, 25 and 30):
 * [low below, healthy up to, high up to], above is very high. Null under 20 or without sex.
 */
export function fatRanges(sex: 'f' | 'm' | null | undefined, age: number | null | undefined): [number, number, number] | null {
  if (!sex || age === null || age === undefined || age < 20) return null
  const band = age < 40 ? 0 : age < 60 ? 1 : 2
  const t: Record<'f' | 'm', [number, number, number][]> = {
    f: [[21, 33, 39], [23, 34, 40], [24, 36, 42]],
    m: [[8, 20, 25], [11, 22, 28], [13, 25, 30]],
  }
  return t[sex][band]
}

export function fatLevel(pct: number, r: [number, number, number]): Level {
  return pct < r[0] ? 'low' : pct < r[1] ? 'healthy' : pct < r[2] ? 'high' : 'very-high'
}

/** The visceral-fat rating as the scales grade it (Tanita): 1–9 healthy, 10–14 high, 15 and over very high. */
export function visceralLevel(rating: number): Level {
  return rating < 10 ? 'healthy' : rating < 15 ? 'high' : 'very-high'
}

/** Kilograms per week the trend moves now (negative: losing). Null with fewer than two weeks of readings. */
export function weeklyRate(days: WeightDay[]): number | null {
  if (days.length < 3) return null
  const span = (Date.parse(days[days.length - 1].day) - Date.parse(days[0].day)) / 86400_000
  if (span < 14) return null
  return Number((days[days.length - 1].slope * 7).toFixed(2))
}

/** Body-mass index; null without a height. */
export function bmi(kg: number, heightCm: number | null | undefined): number | null {
  if (!heightCm) return null
  return Number((kg / (heightCm / 100) ** 2).toFixed(1))
}

// ---------- The person ----------

/** Whole years on [on] for a YYYY-MM-DD date of birth. */
export function ageOn(birthDate: string | null | undefined, on: Date = new Date()): number | null {
  if (!birthDate) return null
  const [y, m, d] = birthDate.split('-').map(Number)
  let age = on.getUTCFullYear() - y
  if (on.getUTCMonth() + 1 < m || (on.getUTCMonth() + 1 === m && on.getUTCDate() < d)) age--
  return age
}
