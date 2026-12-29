// Nights: when a band says the person slept, and its stages. One row per stretch of sleep (a nap is its own). Shared by
// the server and the phone's standalone mode. docs/DATA_MODEL.md#sleeps, docs/HEALTH.md#sleep.

import type { Point } from './curves.ts'
import { dayOf, validZone } from './measurements.ts'

/** asleep: a band that does not say which. The stages are the band's estimate from movement and pulse, not an EEG. */
export const STAGES = ['deep', 'light', 'rem', 'awake', 'asleep'] as const
export type Stage = (typeof STAGES)[number]
const isStage = (v: unknown): v is Stage => STAGES.includes(v as Stage)

/** How long, in minutes, and which stage: one after the other from the start of the sleep. */
export type StageSpan = [minutes: number, stage: Stage]

/** When the person says they fell asleep and woke up: over what the band and the pulse say. */
export interface OwnTimes { start: number; end: number }

export interface SleepInput { id?: string; start: number; end: number; tz: string; stages: StageSpan[]; device: string; own?: OwnTimes | null }
export interface Sleep extends Required<Omit<SleepInput, 'own'>> {
  /** The day it belongs to: the one the person woke up in. */
  day: string
  createdAt: number
  updatedAt: number
  own?: OwnTimes | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EARLIEST = Date.UTC(2010, 0, 1)
const MINUTE = 60_000

type Checked = Omit<Sleep, 'id' | 'createdAt' | 'updatedAt' | 'own'> & { id: string | null; own?: OwnTimes | null }

/** The person's own times, checked: within a day of each other, the start first. */
export function checkOwn(v: unknown): { ok: true; own: OwnTimes | null } | { ok: false; problem: string } {
  if (v === null) return { ok: true, own: null }
  const o = v as Record<string, unknown>
  if (typeof v !== 'object' || !Number.isInteger(o.start) || !Number.isInteger(o.end) || (o.start as number) < EARLIEST) return { ok: false, problem: 'own is { start, end } in epoch milliseconds, or null' }
  const [start, end] = [o.start as number, o.end as number]
  if (end - start < 5 * MINUTE || end - start > 24 * 60 * MINUTE) return { ok: false, problem: 'own times are from 5 minutes to 24 hours apart' }
  return { ok: true, own: { start, end } }
}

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
  const own = b.own === undefined ? null : checkOwn(b.own)
  if (own && !own.ok) return own
  return { ok: true, s: { id: (b.id as string | undefined)?.toLowerCase() ?? null, start, end, tz: b.tz, stages, device: b.device.trim(), day: dayOf(end, b.tz), ...(own?.own ? { own: own.own } : {}) } }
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

// ---------- A sleep as shown: joined to its neighbours and corrected ----------

/**
 * A band's stretch as it is shown: joined to those near it (a night it cut in two) and with its times corrected. What the
 * band gave is kept as it came; this is worked out each time it is shown, so that nothing it said is lost.
 */
export interface ShownSleep extends Sleep {
  /** The ids it is made of: its own and those joined to it (to delete them, or set their times, together). */
  parts: string[]
  /** From when to when the band said, before anything was corrected. */
  band: { start: number; end: number }
  /** What moved its times: the person's own, the phone in their hands, the pulse. None: as the band said. */
  fixed: ('own' | 'phone' | 'pulse')[]
}

/** What else says the person was awake: the band's pulse, and the minutes they had the app open (metric awake, the phone's). */
export interface Evidence { hr: Point[]; awake: Point[]; updatedAt: number }

/** Two stretches of a band closer than this are one night, awake in between; further apart, a nap is its own. */
export const JOIN_MINUTES = 120
/** The app opened this near the beginning or the end: awake until then, or from then on, whatever the band thought. */
export const EDGE_MINUTES = 45
/** The pulse moves an end by up to this. */
export const PULSE_MINUTES = 90

const push = (out: StageSpan[], minutes: number, stage: Stage) => {
  if (minutes <= 0) return
  const prev = out[out.length - 1]
  if (prev && prev[1] === stage) prev[0] += minutes; else out.push([minutes, stage])
}

/** The stages from minute [from] to minute [to] of the sleep. */
export function cutStages(stages: StageSpan[], from: number, to: number): StageSpan[] {
  const out: StageSpan[] = []
  let at = 0
  for (const [m, stage] of stages) {
    push(out, Math.min(at + m, to) - Math.max(at, from), stage)
    at += m
  }
  return out
}

const span = (s: { start: number; end: number }) => Math.round((s.end - s.start) / MINUTE)
const staged = (s: Sleep): StageSpan[] => (s.stages.length ? s.stages : [[span(s), 'asleep']])

/** One device's stretches, the ones near each other together, each group as one. */
function joined(list: Sleep[]): ShownSleep[] {
  const groups: Sleep[][] = []
  for (const s of [...list].sort((a, b) => a.start - b.start)) {
    const g = groups[groups.length - 1]
    if (g && s.start - Math.max(...g.map(x => x.end)) <= JOIN_MINUTES * MINUTE) g.push(s); else groups.push([s])
  }
  return groups.map(g => {
    const main = [...g].sort((a, b) => span(b) - span(a))[0]
    const last = [...g].sort((a, b) => b.end - a.end)[0]
    const base = { ...main, parts: g.map(s => s.id), own: g.find(s => s.own)?.own ?? null, fixed: [] }
    if (g.length === 1) return { ...base, band: { start: main.start, end: main.end } }
    const stages: StageSpan[] = []
    let at = g[0].start
    for (const s of g) {
      push(stages, Math.round((s.start - at) / MINUTE), 'awake')
      for (const [m, stage] of cutStages(staged(s), Math.max(0, Math.round((at - s.start) / MINUTE)), Infinity)) push(stages, m, stage)
      at = Math.max(at, s.end)
    }
    return {
      ...base, start: g[0].start, end: at, stages, day: last.day, band: { start: g[0].start, end: at },
      createdAt: Math.min(...g.map(s => s.createdAt)), updatedAt: Math.max(...g.map(s => s.updatedAt)),
    }
  })
}

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2 }

/**
 * The sleep with its ends where the evidence puts them (docs/HEALTH.md#sleep):
 *  - the person's own times, if they set them, and nothing else;
 *  - the app opened near an end: awake up to then, or from then on; opened in the middle, awake for those minutes;
 *  - the pulse: at either end, two readings or more in a row well over the night's (its median, plus 8 or 12 %) are
 *    someone awake lying still, which a band takes for light sleep; the end goes between the last calm one and them.
 * What is left under five minutes was not a sleep at all.
 */
export function corrected(s: ShownSleep, e?: Evidence): ShownSleep | null {
  let start = s.start, end = s.end
  const fixed: ShownSleep['fixed'] = []
  const awake: [number, number][] = []
  if (s.own) {
    start = Math.min(Math.max(s.own.start, s.start), s.end)
    end = Math.max(Math.min(s.own.end, s.end), start)
    fixed.push('own')
  } else if (e) {
    for (const [m] of e.awake) {
      const t = m * MINUTE
      if (t < start || t >= end) continue
      const fromStart = t - s.start, toEnd = s.end - t
      if (fromStart <= EDGE_MINUTES * MINUTE && fromStart <= toEnd) start = t + MINUTE
      else if (toEnd <= EDGE_MINUTES * MINUTE) end = t
      else { awake.push([t - 2 * MINUTE, t + 3 * MINUTE]); continue }
      if (!fixed.includes('phone')) fixed.push('phone')
    }
    const hr = e.hr.filter(([m]) => m * MINUTE >= start && m * MINUTE < end).sort((a, b) => a[0] - b[0])
    if (hr.length >= 6) {
      const night = median(hr.map(p => p[1]))
      const high = night + Math.max(8, Math.round(night * 0.12))
      const between = (a: Point, b: Point) => Math.round((a[0] + b[0]) / 2) * MINUTE
      let i = 0
      while (i < hr.length && hr[i][1] >= high) i++
      if (i >= 2 && i < hr.length && hr[0][0] * MINUTE - start <= 20 * MINUTE) {
        const t = between(hr[i - 1], hr[i])
        if (t - start <= PULSE_MINUTES * MINUTE) { start = t; fixed.push('pulse') }
      }
      let j = 0
      while (j < hr.length && hr[hr.length - 1 - j][1] >= high) j++
      if (j >= 2 && j < hr.length && end - hr[hr.length - 1][0] * MINUTE <= 20 * MINUTE) {
        const t = between(hr[hr.length - 1 - j], hr[hr.length - j])
        if (end - t <= PULSE_MINUTES * MINUTE && t > start) { end = t; if (!fixed.includes('pulse')) fixed.push('pulse') }
      }
    }
  }
  const from = Math.round((start - s.start) / MINUTE), to = Math.round((end - s.start) / MINUTE)
  if (to - from < 5) return null
  let stages = s.stages.length || awake.length ? cutStages(staged(s), from, to) : []
  for (const [a, b] of awake) {
    const x = Math.max(0, Math.round((a - start) / MINUTE)), y = Math.min(to - from, Math.round((b - start) / MINUTE))
    if (y > x) stages = [...cutStages(stages, 0, x), [y - x, 'awake'] as StageSpan, ...cutStages(stages, y, Infinity)].reduce((o, [m, st]) => (push(o, m, st), o), [] as StageSpan[])
  }
  return {
    ...s, start: s.start + from * MINUTE, end: s.start + to * MINUTE, stages, fixed,
    // Health Connect takes a night again only with a higher version: the pulse that moved it is newer than the night
    updatedAt: Math.max(s.updatedAt, e?.updatedAt ?? 0),
  }
}

/** The evidence of a band's nights, from the curves of those days (hr of each band, awake of the phone). */
export function evidenceOf(curves: { metric: string; device: string; points?: Point[]; updatedAt: number }[]): (device: string) => Evidence {
  const awake = curves.filter(c => c.metric === 'awake')
  const awakePoints = awake.flatMap(c => c.points ?? []), awakeAt = Math.max(0, ...awake.map(c => c.updatedAt))
  return device => {
    const hr = curves.filter(c => c.metric === 'hr' && c.device === device)
    return { hr: hr.flatMap(c => c.points ?? []), awake: awakePoints, updatedAt: Math.max(awakeAt, ...hr.map(c => c.updatedAt)) }
  }
}

/** The day before (YYYY-MM-DD): a night that ends on a day began on the one before it, and so did its pulse. */
export const dayBefore = (day: string) => new Date(Date.parse(day + 'T12:00:00Z') - 86400_000).toISOString().slice(0, 10)

/** A day's sleep: its longest stretch first (the night), then the naps, and all of them added up. */
export interface Night { day: string; sleeps: ShownSleep[]; total: SleepStats }

/**
 * The sleeps by the day the person woke up, oldest first, from one device a day: the one that saw more sleep (the one that
 * was worn). Two bands on the same night are never added up. Each band's stretches near each other are one, and with
 * [evidence] their ends are corrected (corrected()).
 */
export function nights(list: Sleep[], evidence?: (device: string) => Evidence): Night[] {
  const byDevice = new Map<string, Sleep[]>()
  for (const s of list) byDevice.set(s.device, [...(byDevice.get(s.device) ?? []), s])
  const shown = [...byDevice].flatMap(([device, sleeps]) => joined(sleeps).map(s => corrected(s, evidence?.(device))).filter((s): s is ShownSleep => s !== null))
  const days = new Map<string, Map<string, ShownSleep[]>>()
  for (const s of shown) {
    const d = days.get(s.day) ?? new Map<string, ShownSleep[]>()
    d.set(s.device, [...(d.get(s.device) ?? []), s])
    days.set(s.day, d)
  }
  const total = (sleeps: ShownSleep[]) => sleeps.map(sleepStats).reduce((a, b) => ({
    asleep: a.asleep + b.asleep, inBed: a.inBed + b.inBed, deep: a.deep + b.deep, light: a.light + b.light, rem: a.rem + b.rem, awake: a.awake + b.awake,
  }))
  return [...days].sort((a, b) => a[0].localeCompare(b[0])).map(([day, devices]) => {
    const best = [...devices.values()].map(sleeps => ({ sleeps, total: total(sleeps) })).sort((a, b) => b.total.asleep - a.total.asleep)[0]
    return { day, total: best.total, sleeps: best.sleeps.sort((a, b) => (b.end - b.start) - (a.end - a.start)) }
  })
}
