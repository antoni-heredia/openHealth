// What goes out to Health Connect, and how it is written there: each kind of data can be chosen (You → Health Connect), and
// each record has a name of its own, so that writing it again replaces it. The phone's plugin only builds what this says
// (frontend/android/…/health/HealthPlugin.kt); frontend/src/lib/healthOut.ts decides when. docs/HEALTH.md#health-connect

import { type Curve, type Metric, type Point, stretchOf } from './curves.ts'
import type { BpValue, Measurement, RestingHrValue, Spo2Value, WeightValue } from './measurements.ts'
import type { Sleep, Stage } from './sleep.ts'

/**
 * What can be chosen, in the order it is offered. Not here: stress and the ECG, which Health Connect has no place for; a band's
 * estimated blood pressure, which there would be taken for the monitor's; and basal metabolism, from which Health Connect
 * works out the day's total energy that openHealth then reads.
 */
export const OUT = ['weight', 'fat', 'composition', 'bp', 'hr', 'resting_hr', 'spo2', 'hrv', 'sleep', 'steps'] as const
export type Out = (typeof OUT)[number]
export const isOut = (v: unknown): v is Out => OUT.includes(v as Out)
/** What goes out until someone chooses. */
export const OUT_AT_FIRST: readonly Out[] = ['weight', 'fat', 'bp']

/** Where each comes from: the readings, a band's curve, the nights. */
export const OUT_READINGS: Partial<Record<Out, Measurement['type']>> = { weight: 'weight', fat: 'weight', composition: 'weight', bp: 'bp', resting_hr: 'resting_hr', spo2: 'spo2' }
export const OUT_CURVES: Partial<Record<Out, Metric>> = { hr: 'hr', spo2: 'spo2', hrv: 'hrv', steps: 'steps' }
/** What only a band gives. */
export const OUT_BAND: readonly Out[] = ['hr', 'hrv', 'sleep', 'steps']

interface Base {
  /** Its name in Health Connect, the same each time it is written. */
  id: string
  /** The highest one stays. */
  version: number
  tz: string
  device: string | null
  manual?: boolean
}
/** A record as the plugin takes it. Times in epoch milliseconds. */
export type HcOut = Base & (
  | { type: 'weight' | 'lean' | 'water' | 'bone'; at: number; kg: number }
  | { type: 'fat' | 'spo2'; at: number; pct: number }
  | { type: 'bp'; at: number; sys: number; dia: number; arm?: 'left' | 'right' }
  | { type: 'resting_hr'; at: number; bpm: number }
  | { type: 'hrv'; at: number; ms: number }
  | { type: 'hr'; start: number; end: number; samples: [at: number, bpm: number][] }
  | { type: 'steps'; start: number; end: number; count: number }
  | { type: 'sleep'; start: number; end: number; stages: [start: number, end: number, stage: Stage][] }
)

const MINUTE = 60_000
const round = (n: number) => Number(n.toFixed(2))

type Reading = Pick<Measurement, 'id' | 'type' | 'at' | 'value'> & Partial<Pick<Measurement, 'tz' | 'source' | 'device' | 'updatedAt'>>

/** A reading of the scale, the monitor or typed in: only those are ours to write. [tz]: for one that does not say. */
export function outOfReading(m: Reading, on: ReadonlySet<Out>, tz: string): HcOut[] {
  if (m.source !== 'ble' && m.source !== 'manual') return []
  const of = (kind: string) => ({ id: `${m.id}-${kind}`, version: m.updatedAt ?? 1, tz: m.tz ?? tz, device: m.device ?? null, manual: m.source === 'manual', at: m.at })
  const out: HcOut[] = []
  if (m.type === 'weight') {
    const v = m.value as WeightValue
    if (on.has('weight')) out.push({ ...of('weight'), type: 'weight', kg: v.kg })
    if (on.has('fat') && v.fatPct) out.push({ ...of('fat'), type: 'fat', pct: v.fatPct })
    if (on.has('composition')) {
      if (v.fatPct) out.push({ ...of('lean'), type: 'lean', kg: round(v.kg * (1 - v.fatPct / 100)) })
      if (v.waterPct) out.push({ ...of('water'), type: 'water', kg: round((v.kg * v.waterPct) / 100) })
      if (v.boneKg) out.push({ ...of('bone'), type: 'bone', kg: v.boneKg })
    }
  }
  if (m.type === 'bp' && on.has('bp')) {
    const { sys, dia, arm } = m.value as BpValue
    out.push({ ...of('bp'), type: 'bp', sys, dia, ...(arm ? { arm } : {}) })
  }
  if (m.type === 'resting_hr' && on.has('resting_hr')) out.push({ ...of('resting_hr'), type: 'resting_hr', bpm: Math.round((m.value as RestingHrValue).bpm) })
  if (m.type === 'spo2' && on.has('spo2')) out.push({ ...of('spo2'), type: 'spo2', pct: (m.value as Spo2Value).pct })
  return out
}

/**
 * A band's day. The pulse goes in one record an hour; oxygen and variability, one a reading; the steps, one for each stretch
 * the band counts by, the one still going on up to now.
 */
export function outOfCurve(c: Pick<Curve, 'metric' | 'tz' | 'device' | 'updatedAt'> & { points?: Point[] }, now: number): HcOut[] {
  const points = (c.points ?? []).filter(p => p[0] * MINUTE < now)
  const base = { version: c.updatedAt, tz: c.tz, device: c.device }
  if (!points.length) return []
  if (c.metric === 'hr') {
    const hours = new Map<number, Point[]>()
    for (const p of points) { const h = Math.floor(p[0] / 60); hours.set(h, [...(hours.get(h) ?? []), p]) }
    return [...hours].map(([h, list]) => ({
      ...base, id: `hr-${h}`, type: 'hr' as const, start: list[0][0] * MINUTE, end: Math.min(list[list.length - 1][0] * MINUTE + MINUTE, now),
      samples: list.map(([m, v]): [number, number] => [m * MINUTE, Math.round(v)]),
    }))
  }
  if (c.metric === 'spo2') return points.map(([m, v]) => ({ ...base, id: `spo2-${m}`, type: 'spo2' as const, at: m * MINUTE, pct: v }))
  // Health Connect takes no more than 200 ms
  if (c.metric === 'hrv') return points.filter(p => p[1] <= 200).map(([m, v]) => ({ ...base, id: `hrv-${m}`, type: 'hrv' as const, at: m * MINUTE, ms: v }))
  if (c.metric === 'steps') {
    const every = stretchOf({ tz: c.tz, points })
    return points.map(([m, n], i) => ({
      ...base, id: `steps-${m}`, type: 'steps' as const, start: m * MINUTE, end: Math.min((points[i + 1]?.[0] ?? Infinity) * MINUTE, (m + every) * MINUTE, now), count: Math.round(n),
    }))
  }
  return []
}

export function outOfSleep(s: Pick<Sleep, 'id' | 'start' | 'end' | 'tz' | 'stages' | 'device' | 'updatedAt'>): HcOut {
  const stages: [number, number, Stage][] = []
  let at = s.start
  for (const [minutes, stage] of s.stages) {
    const end = Math.min(at + minutes * MINUTE, s.end)
    if (end > at) stages.push([at, end, stage])
    at = end
  }
  return { id: sleepName(s.id), version: s.updatedAt, tz: s.tz, device: s.device, type: 'sleep', start: s.start, end: s.end, stages }
}
export const sleepName = (id: string) => `${id}-sleep`
