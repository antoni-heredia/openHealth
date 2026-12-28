// Nights: when a band says the person slept, and its stages. One row per stretch of sleep (a nap is its own). Shared by
// the server and the phone's standalone mode. docs/DATA_MODEL.md#sleeps, docs/HEALTH.md#sleep.

import { dayOf, validZone } from './measurements.ts'

/** asleep: a band that does not say which. The stages are the band's estimate from movement and pulse, not an EEG. */
export const STAGES = ['deep', 'light', 'rem', 'awake', 'asleep'] as const
export type Stage = (typeof STAGES)[number]
const isStage = (v: unknown): v is Stage => STAGES.includes(v as Stage)

/** How long, in minutes, and which stage: one after the other from the start of the sleep. */
export type StageSpan = [minutes: number, stage: Stage]

export interface SleepInput { id?: string; start: number; end: number; tz: string; stages: StageSpan[]; device: string }
export interface Sleep extends Required<SleepInput> {
  /** The day it belongs to: the one the person woke up in. */
  day: string
  createdAt: number
  updatedAt: number
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EARLIEST = Date.UTC(2010, 0, 1)
const MINUTE = 60_000

type Checked = Omit<Sleep, 'id' | 'createdAt' | 'updatedAt'> & { id: string | null }

/** A sleep as sent (POST /api/v1/sleeps), checked. Stages that go past its end are cut there. */
export function checkSleep(body: unknown, now = Date.now()): { ok: true; s: Checked } | { ok: false; problem: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, problem: 'a sleep must be an object' }
  const b = body as Record<string, unknown>
  if (b.id !== undefined && (typeof b.id !== 'string' || !UUID.test(b.id))) return { ok: false, problem: 'id must be a uuid' }
  if (!Number.isInteger(b.start) || (b.start as number) < EARLIEST) return { ok: false, problem: 'start must be a time in epoch milliseconds' }
  if (!Number.isInteger(b.end) || (b.end as number) > now + 10 * MINUTE) return { ok: false, problem: 'end must be a time in epoch milliseconds, not in the future' }
  const [start, end] = [b.start as number, b.end as number]
  if (end - start < 5 * MINUTE || end - start > 24 * 60 * MINUTE) return { ok: false, problem: 'a sleep lasts from 5 minutes to 24 hours' }
  if (typeof b.tz !== 'string' || !validZone(b.tz)) return { ok: false, problem: 'tz must be an IANA time zone' }
  if (typeof b.device !== 'string' || !b.device.trim() || b.device.length > 80) return { ok: false, problem: 'device must be a short text' }
  if (b.stages !== undefined && (!Array.isArray(b.stages) || b.stages.length > 1000)) return { ok: false, problem: 'stages must be a list of up to 1000' }
  const stages: StageSpan[] = []
  let left = Math.round((end - start) / MINUTE)
  for (const s of (b.stages ?? []) as unknown[]) {
    if (!Array.isArray(s) || s.length !== 2 || !Number.isInteger(s[0]) || s[0] < 0 || !isStage(s[1])) return { ok: false, problem: `a stage is [minutes, one of ${STAGES.join(', ')}]` }
    const minutes = Math.min(s[0] as number, left)
    if (!minutes) continue
    left -= minutes
    const prev = stages[stages.length - 1]
    if (prev && prev[1] === s[1]) prev[0] += minutes; else stages.push([minutes, s[1]])
  }
  return { ok: true, s: { id: (b.id as string | undefined)?.toLowerCase() ?? null, start, end, tz: b.tz, stages, device: b.device.trim(), day: dayOf(end, b.tz) } }
}

type Kept = { id: string; start: number; end: number; deletedAt?: number | null }

const overlap = (a: { start: number; end: number }, b: { start: number; end: number }) => Math.min(a.end, b.end) - Math.max(a.start, b.start)

/**
 * What to do with a sleep the band gives, given the ones kept from the same band that overlap it:
 *  - one still here → `update` it (read at 7:00 while still asleep, then whole; or the band thought again), and `drop`
 *    the others it covers (two stretches the band has joined);
 *  - only deleted ones → `skip`: a deleted night is not brought back by reading the band again;
 *  - none → `insert`.
 */
export function sleepDecision(s: { start: number; end: number }, kept: Kept[]):
  { action: 'insert' } | { action: 'skip'; id: string } | { action: 'update'; id: string; drop: string[] } {
  const near = kept.filter(k => overlap(s, k) > 0).sort((a, b) => overlap(s, b) - overlap(s, a))
  const live = near.filter(k => !k.deletedAt)
  if (live.length) return { action: 'update', id: live[0].id, drop: live.slice(1).map(k => k.id) }
  return near.length ? { action: 'skip', id: near[0].id } : { action: 'insert' }
}

export interface SleepStats {
  /** Minutes asleep: every stage but awake; the whole stretch when the band gives no stages. */
  asleep: number
  inBed: number
  deep: number
  light: number
  rem: number
  awake: number
}

export function sleepStats(s: Pick<Sleep, 'start' | 'end' | 'stages'>): SleepStats {
  const inBed = Math.round((s.end - s.start) / MINUTE)
  const t: Record<Stage, number> = { deep: 0, light: 0, rem: 0, awake: 0, asleep: 0 }
  for (const [m, stage] of s.stages) t[stage] += m
  const staged = t.deep + t.light + t.rem + t.asleep
  return { asleep: s.stages.length ? staged : inBed, inBed, deep: t.deep, light: t.light, rem: t.rem, awake: t.awake }
}

/** A day's sleep: its longest stretch first (the night), then the naps, and all of them added up. */
export interface Night { day: string; sleeps: Sleep[]; total: SleepStats }

/**
 * The sleeps by the day the person woke up, oldest first, from one device a day: the one that saw more sleep (the one that
 * was worn). Two bands on the same night are never added up.
 */
export function nights(list: Sleep[]): Night[] {
  const days = new Map<string, Map<string, Sleep[]>>()
  for (const s of list) {
    const d = days.get(s.day) ?? new Map<string, Sleep[]>()
    d.set(s.device, [...(d.get(s.device) ?? []), s])
    days.set(s.day, d)
  }
  const total = (sleeps: Sleep[]) => sleeps.map(sleepStats).reduce((a, b) => ({
    asleep: a.asleep + b.asleep, inBed: a.inBed + b.inBed, deep: a.deep + b.deep, light: a.light + b.light, rem: a.rem + b.rem, awake: a.awake + b.awake,
  }))
  return [...days].sort((a, b) => a[0].localeCompare(b[0])).map(([day, devices]) => {
    const best = [...devices.values()].map(sleeps => ({ sleeps, total: total(sleeps) })).sort((a, b) => b.total.asleep - a.total.asleep)[0]
    return { day, total: best.total, sleeps: best.sleeps.sort((a, b) => (b.end - b.start) - (a.end - a.start)) }
  })
}
