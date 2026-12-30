// Training sessions: gym, runs, rides, ski days, a watch's workouts. openHealth is not their owner: it keeps a summary
// of each one, from Health Connect (the phone) or from the app that owns it (openGym, openRunning, openSlope), with a
// way back to that app. The same session arriving both ways is kept once (sessionDecision). Shared by the server and
// the phone's standalone mode, as core/measurements.ts. docs/DATA_MODEL.md#sessions.

import type { ActivityLevel, Bmr, DayEnergy } from './energy.ts'

export const SPORTS = ['strength', 'run', 'walk', 'hike', 'ride', 'swim', 'ski', 'snowboard', 'yoga', 'hiit', 'row', 'other'] as const
export type Sport = (typeof SPORTS)[number]

export const SESSION_SOURCES = ['healthconnect', 'opengym', 'openrunning', 'openslope', 'manual'] as const
export type SessionSource = (typeof SESSION_SOURCES)[number]

export const isSport = (v: unknown): v is Sport => SPORTS.includes(v as Sport)
export const isSessionSource = (v: unknown): v is SessionSource => SESSION_SOURCES.includes(v as SessionSource)

export interface SessionInput {
  id?: string
  sport: Sport
  /** Epoch ms. */
  start: number
  end: number
  tz?: string | null
  title?: string
  kcal?: number | null
  /** Active and basal over its time, when an app saved it (a watch). */
  totalKcal?: number | null
  distanceM?: number | null
  elevGainM?: number | null
  hrAvg?: number | null
  hrMax?: number | null
  /** What only its own app knows: a workout's volume and sets, a ski day's runs and vertical. Small. */
  details?: Record<string, unknown>
  source: SessionSource
  sourceRef?: string | null
  /** The Android package that wrote it to Health Connect ("ch.duartesantos.opengym", "com.fitbit.FitbitMobile"). */
  origin?: string | null
  /** The session in the app that owns it ("opengym:w-1712345678", "openrunning:<uuid>"): how one session is told apart. */
  appRef?: string | null
}

export interface Session extends Required<Omit<SessionInput, 'id'>> { id: string; createdAt: number; updatedAt: number }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const APP_REF = /^(opengym|openrunning|openslope):[\w.-]{1,80}$/
const EARLIEST = Date.UTC(1990, 0, 1)
const WEEK = 7 * 86400_000

const NUMBERS: Record<'kcal' | 'totalKcal' | 'distanceM' | 'elevGainM' | 'hrAvg' | 'hrMax', [number, number, number]> = {
  kcal: [0, 20_000, 1], totalKcal: [0, 30_000, 1], distanceM: [0, 1_000_000, 1], elevGainM: [0, 30_000, 1], hrAvg: [20, 250, 1], hrMax: [20, 250, 1],
}

type Checked = Omit<Session, 'createdAt' | 'updatedAt' | 'id'> & { id: string | null }

/** A session as sent (POST /api/v1/sessions), checked and cleaned. */
export function checkSession(body: unknown, now = Date.now()): { ok: true; s: Checked } | { ok: false; field: string; problem: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, field: '', problem: 'a session must be an object' }
  const b = body as Record<string, unknown>
  if (b.id !== undefined && (typeof b.id !== 'string' || !UUID.test(b.id))) return { ok: false, field: 'id', problem: 'id must be a uuid' }
  if (!isSport(b.sport)) return { ok: false, field: 'sport', problem: `sport must be one of ${SPORTS.join(', ')}` }
  if (!Number.isInteger(b.start) || (b.start as number) < EARLIEST || (b.start as number) > now + 10 * 60_000) {
    return { ok: false, field: 'start', problem: 'start must be a time in epoch milliseconds, not in the future' }
  }
  const start = b.start as number
  if (!Number.isInteger(b.end) || (b.end as number) < start || (b.end as number) - start > WEEK) {
    return { ok: false, field: 'end', problem: 'end must be after start, within a week' }
  }
  if (b.tz != null && (typeof b.tz !== 'string' || b.tz.length > 64)) return { ok: false, field: 'tz', problem: 'tz must be an IANA time zone' }
  if (b.title != null && typeof b.title !== 'string') return { ok: false, field: 'title', problem: 'title must be a text' }
  const source = b.source ?? 'manual'
  if (!isSessionSource(source)) return { ok: false, field: 'source', problem: `source must be one of ${SESSION_SOURCES.join(', ')}` }
  if (b.sourceRef != null && (typeof b.sourceRef !== 'string' || !b.sourceRef || b.sourceRef.length > 200)) {
    return { ok: false, field: 'sourceRef', problem: 'sourceRef must be a short text' }
  }
  if (source !== 'manual' && b.sourceRef == null) return { ok: false, field: 'sourceRef', problem: 'a session from another app needs its sourceRef' }
  if (b.origin != null && (typeof b.origin !== 'string' || b.origin.length > 120)) return { ok: false, field: 'origin', problem: 'origin must be a package name' }
  if (b.appRef != null && (typeof b.appRef !== 'string' || !APP_REF.test(b.appRef))) return { ok: false, field: 'appRef', problem: 'appRef must look like opengym:<id>' }
  const nums: Record<string, number | null> = {}
  for (const [k, [min, max, step]] of Object.entries(NUMBERS)) {
    const v = b[k]
    if (v === undefined || v === null) { nums[k] = null; continue }
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) return { ok: false, field: k, problem: `${k} must be between ${min} and ${max}` }
    nums[k] = Math.round(v / step) * step
  }
  let details: Record<string, unknown> = {}
  if (b.details != null) {
    if (typeof b.details !== 'object' || Array.isArray(b.details)) return { ok: false, field: 'details', problem: 'details must be an object' }
    if (JSON.stringify(b.details).length > 4096) return { ok: false, field: 'details', problem: 'details must be under 4 KB' }
    details = b.details as Record<string, unknown>
  }
  return {
    ok: true,
    s: {
      id: (b.id as string | undefined)?.toLowerCase() ?? null,
      sport: b.sport, start, end: b.end as number, tz: (b.tz as string | null | undefined) ?? null,
      title: String(b.title ?? '').trim().slice(0, 120),
      kcal: nums.kcal, totalKcal: nums.totalKcal, distanceM: nums.distanceM, elevGainM: nums.elevGainM, hrAvg: nums.hrAvg, hrMax: nums.hrMax,
      details, source, sourceRef: (b.sourceRef as string | null | undefined) ?? null,
      origin: (b.origin as string | null | undefined) ?? null, appRef: (b.appRef as string | null | undefined) ?? null,
    },
  }
}

// ---------- Which app it belongs to ----------

/**
 * The session in its own app, from what Health Connect says about a record: openGym writes "opengym-w-<workout id>",
 * openRunning "openrunning-<uuid>-session" (docs/dev/SISTER_APPS.md in both), openSlope will write "openslope-<uuid>".
 * Any other app: null (it has no link here, the record is the session).
 */
export function appRefOf(origin: string | null | undefined, clientRecordId: string | null | undefined): string | null {
  if (!origin || !clientRecordId) return null
  let m
  if (origin.startsWith('ch.duartesantos.opengym') && (m = /^opengym-(w-[\w.-]{1,78})$/.exec(clientRecordId))) return `opengym:${m[1]}`
  if (origin.startsWith('com.toniheredia.openrunning') && (m = /^openrunning-([0-9a-f-]{36})(-session)?$/i.exec(clientRecordId))) return `openrunning:${m[1].toLowerCase()}`
  if (origin.startsWith('com.toniheredia.openslope') && (m = /^openslope-([0-9a-f-]{36})(-session)?$/i.exec(clientRecordId))) return `openslope:${m[1].toLowerCase()}`
  return null
}

/** The apps the sessions usually come from, by package, for showing where one came from. */
export const ORIGIN_NAMES: Record<string, string> = {
  'ch.duartesantos.opengym': 'openGym',
  'com.toniheredia.openrunning': 'openRunning',
  'com.toniheredia.openslope': 'openSlope',
  'com.google.android.apps.fitness': 'Google Fit',
  'com.fitbit.FitbitMobile': 'Fitbit',
  'com.google.android.apps.wear.companion': 'Pixel Watch',
  'com.xiaomi.hm.health': 'Zepp Life',
  'com.huami.watch.hmwatchmanager': 'Zepp',
  'com.sec.android.app.shealth': 'Samsung Health',
  'com.garmin.android.apps.connectmobile': 'Garmin Connect',
  'com.strava': 'Strava',
  'com.polar.polarflow': 'Polar Flow',
  'com.suunto.android': 'Suunto',
  'com.mi.health': 'Mi Fitness',
  'com.withings.wiscale2': 'Withings',
}
export function originName(origin: string | null | undefined): string | null {
  if (!origin) return null
  const hit = Object.keys(ORIGIN_NAMES).find(p => origin === p || origin.startsWith(p + '.'))
  return hit ? ORIGIN_NAMES[hit] : origin
}

// ---------- One session, however many ways it arrives ----------

/** Its own app knows more than Health Connect's copy of it: the link wins. */
const RANK: Record<SessionSource, number> = { manual: 3, opengym: 2, openrunning: 2, openslope: 2, healthconnect: 1 }

type Kept = Pick<Session, 'id' | 'source' | 'sourceRef' | 'sport' | 'start' | 'origin' | 'appRef'> & { deletedAt?: number | null }

/**
 * What to do with an incoming session, given what is kept already:
 *  - the same source and source id → `update` it (a workout edited in its app), unless it was deleted (`exists`: a
 *    deleted one is not brought back);
 *  - the same session in its app (appRef) from a weaker source → `skip` (openGym's link already has it); from a
 *    stronger one → `insert` and `supersede` the weaker copy (the link arrives after Health Connect's copy);
 *  - none of those but the same app wrote one of the same sport within 2 minutes → `skip` (an app that wrote twice).
 */
export function sessionDecision(
  s: Pick<Session, 'source' | 'sport' | 'start' | 'origin' | 'appRef'>,
  found: { same?: Kept | null; sameApp?: Kept | null; near?: Kept | null },
): { action: 'update'; id: string } | { action: 'exists'; id: string } | { action: 'skip'; id: string } | { action: 'insert'; supersede: string | null } {
  if (found.same) return { action: found.same.deletedAt ? 'exists' : 'update', id: found.same.id }
  const other = found.sameApp && !found.sameApp.deletedAt ? found.sameApp : null
  if (other) {
    if (RANK[s.source] <= RANK[other.source]) return { action: 'skip', id: other.id }
    return { action: 'insert', supersede: other.id }
  }
  const near = found.near && !found.near.deletedAt ? found.near : null
  if (near && !s.appRef && near.origin === s.origin && near.sport === s.sport && Math.abs(near.start - s.start) <= 2 * 60_000) {
    return { action: 'skip', id: near.id }
  }
  return { action: 'insert', supersede: null }
}

const ON_FOOT: readonly Sport[] = ['run', 'walk', 'hike']
const alike = (a: Sport, b: Sport) => a === b || (ON_FOOT.includes(a) && ON_FOOT.includes(b))

/**
 * The sessions without the ones another app noticed by itself while one of ours was recording: Google Fit writes a run of
 * its own over openRunning's, shorter and without its name. One of Health Connect's with no app here to go to (no appRef)
 * is such a copy when half of its time or more is inside one that has it, of the same kind (on foot is one kind: a detected
 * walk over a run with walking breaks). It stays stored, and shows again if the other one is deleted.
 * [owned]: where to look for those with an app; the list itself, unless it is only a part (a page, one sport).
 */
export function withoutCopies<T extends Pick<Session, 'source' | 'sport' | 'start' | 'end' | 'appRef'>>(
  list: T[], owned: Pick<Session, 'sport' | 'start' | 'end' | 'appRef'>[] = list,
): T[] {
  const ours = owned.filter(o => o.appRef)
  if (!ours.length) return list
  return list.filter(s => s.source !== 'healthconnect' || s.appRef || s.end <= s.start || !ours.some(o =>
    alike(s.sport, o.sport) && Math.min(s.end, o.end) - Math.max(s.start, o.start) >= (s.end - s.start) / 2))
}

// ---------- Days: steps and active energy ----------

export interface DailyActivity { day: string; steps: number | null; activeKcal: number | null; totalKcal?: number | null; updatedAt?: number }

export function checkDaily(b: unknown): { ok: true; d: DailyActivity } | { ok: false; problem: string } {
  if (typeof b !== 'object' || b === null) return { ok: false, problem: 'a day must be an object' }
  const x = b as Record<string, unknown>
  if (typeof x.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x.day) || Number.isNaN(Date.parse(x.day + 'T00:00:00Z'))) return { ok: false, problem: 'day must be YYYY-MM-DD' }
  const n = (v: unknown, max: number) => (v === undefined || v === null ? null : typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v) : NaN)
  const steps = n(x.steps, 200_000)
  const activeKcal = n(x.activeKcal, 20_000)
  const totalKcal = n(x.totalKcal, 30_000)
  if (Number.isNaN(steps) || Number.isNaN(activeKcal) || Number.isNaN(totalKcal)) return { ok: false, problem: 'steps from 0 to 200000, activeKcal from 0 to 20000, totalKcal from 0 to 30000' }
  return { ok: true, d: { day: x.day, steps, activeKcal, totalKcal } }
}

// ---------- What Today and the Activity screen show ----------

export interface ActivitySummary {
  today: { sessions: Session[]; steps: number | null; activeKcal: number | null; totalKcal: number | null; totalEstimated: boolean }
  /** The last 7 days, today included; the averages a day over the finished ones (today is not over). */
  week: {
    sessions: number; minutes: number; kcal: number; steps: number | null; activeKcal: number | null; totalKcal: number | null; totalEstimated: boolean
    bySport: { sport: Sport; sessions: number; minutes: number }[]
  }
  /** What the estimates start from: the basal metabolism now and the day without exercise. */
  bmr: Bmr | null
  activityLevel: ActivityLevel | null
}

/** [today]: YYYY-MM-DD where the person is. [sessions]: the last week or more; [days]: energyDays of it. */
export function activitySummary(sessions: Session[], days: DayEnergy[], today: string, dayOf: (at: number, tz: string | null) => string,
  basis: { bmr: Bmr | null; activityLevel: ActivityLevel | null } = { bmr: null, activityLevel: null }): ActivitySummary {
  const from = shiftDay(today, -6)
  const inWeek = sessions.filter(s => { const d = dayOf(s.start, s.tz); return d >= from && d <= today })
  const minutes = (s: Session) => Math.round((s.end - s.start) / 60_000)
  const by = new Map<Sport, { sport: Sport; sessions: number; minutes: number }>()
  for (const s of inWeek) {
    const e = by.get(s.sport) ?? { sport: s.sport, sessions: 0, minutes: 0 }
    e.sessions++; e.minutes += minutes(s)
    by.set(s.sport, e)
  }
  const done = days.filter(d => d.day >= from && d.day < today)
  const mean = (k: 'steps' | 'activeKcal' | 'totalKcal') => {
    const v = done.map(d => d[k]).filter((x): x is number => x !== null)
    return v.length ? Math.round(v.reduce((a, x) => a + x, 0) / v.length) : null
  }
  const t = days.find(d => d.day === today)
  return {
    today: {
      sessions: inWeek.filter(s => dayOf(s.start, s.tz) === today).sort((a, b) => a.start - b.start),
      steps: t?.steps ?? null, activeKcal: t?.activeKcal ?? null, totalKcal: t?.totalKcal ?? null, totalEstimated: t?.totalEstimated ?? false,
    },
    week: {
      sessions: inWeek.length,
      minutes: inWeek.reduce((n, s) => n + minutes(s), 0),
      kcal: Math.round(inWeek.reduce((n, s) => n + (s.kcal ?? 0), 0)),
      steps: mean('steps'), activeKcal: mean('activeKcal'), totalKcal: mean('totalKcal'),
      totalEstimated: done.some(d => d.totalEstimated),
      bySport: [...by.values()].sort((a, b) => b.minutes - a.minutes),
    },
    bmr: basis.bmr,
    activityLevel: basis.activityLevel,
  }
}

/** "2026-12-22" moved by [n] calendar days. */
export function shiftDay(day: string, n: number): string {
  const d = new Date(day + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
