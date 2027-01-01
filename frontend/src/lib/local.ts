// The api's own routes answered from the device's storage (lib/kv.ts) with the server's checks and summary (core/), so every
// screen works the same: the phone app without a server (connecting one later moves everything there, lib/sync.ts) and, with
// one, the copy of the account that every device keeps (lib/replica.ts).

import { ApiError, type Call, type User } from '../endpoints.ts'
import type { Kv, Op } from './kv.ts'
import { router, type Params } from '../../../core/routes.ts'
import { BLANK_PROFILE, checkProfilePatch, COMPOSITION_FIELDS, profileView, type ProfileFields } from '../../../core/profile.ts'
import { withComposition } from '../../../core/composition.ts'
import type { WeightValue } from '../../../core/measurements.ts'
import { checkMeasurement, isType, TYPES, type Measurement } from '../../../core/measurements.ts'
import { summarise } from '../../../core/summary.ts'
import { activitySummary, checkDaily, checkSession, isSport, sessionDecision, shiftDay, SPORTS, withoutCopies, type DailyActivity, type Session } from '../../../core/sessions.ts'
import { dayOf, validZone } from '../../../core/measurements.ts'
import { bmrOn, energyFor } from '../../../core/energy.ts'
import { checkLabReport, type LabReport } from '../../../core/labs.ts'
import { analyseEcg, checkEcg, encodeSamples, type EcgSummary } from '../../../core/ecg.ts'
import { bestCurves, byDay, checkCurve, curveKey, curveStats, mergeDay, stepsOfDays, withBandSteps, type Curve, type Point } from '../../../core/curves.ts'
import { checkOwn, checkSleep, dayBefore, evidenceOf, nights, sleepDecision, type Sleep } from '../../../core/sleep.ts'
import { vitals } from '../../../core/vitals.ts'

/**
 * An ECG strip as it is kept: as the server answers it, and its tombstone. Its samples (base64) go apart, in `samples` (until
 * 0.4.0-beta.17, in it).
 */
export type StoredEcg = {
  id: string; start: number; durationMs: number; hz: number; unitUv: number; lead: string; source: string; device: string | null
  note: string; leadOff: number; summary: EcgSummary; createdAt: number; updatedAt: number; samples?: string; deletedAt: number | null
}

/**
 * A curve as it is kept. Its points go apart, in `points` (until 0.4.0-beta.17, in it). In the copy of an account they may
 * not be here yet, or ([stale]) not be the server's last ones: lib/replica.ts brings them.
 */
export type StoredCurve = Curve & { stale?: boolean }
export type StoredSleep = Sleep & { deletedAt: number | null }
export type StoredLab = LabReport & { deletedAt: number | null }

/** Who uses a phone on its own: nobody to name. */
export const LOCAL_USER: User = { id: 'local', handle: '', displayName: '', role: 'member' }

/** A reading as it is kept: the server's view plus its tombstone. */
export type Stored = Measurement & { deletedAt: number | null }

type Handler = (p: Params, q: URLSearchParams, body: any) => Promise<unknown>

/** A session as it is kept: the server's view plus its tombstone. */
export type StoredSession = Session & { deletedAt: number | null }

const fail = (status: number, code: string, message: string, field?: string) => new ApiError(status, code, message, field)
const notFound = () => fail(404, 'not-found', 'no such reading')
const DAY = 86400_000
/** What a server would have too: moved there when one is connected (lib/sync.ts). */
export const DATA = ['measurements', 'sessions', 'daily', 'labs', 'ecg', 'curves', 'sleeps'] as const

export function createLocal(kv: Kv) {
  const fields = async (): Promise<ProfileFields> => ({ ...BLANK_PROFILE, ...(await kv.get<ProfileFields>('meta', 'profile')) })
  const view = ({ deletedAt: _, ...m }: Stored): Measurement => m
  const live = async () => (await kv.all<Stored>('measurements')).filter(m => !m.deletedAt)

  /** As api/measurements.js saveMany(): the same id, or the same source and source id, is the same reading. */
  async function save(list: unknown[], now: number, batch: boolean): Promise<[Stored, boolean][]> {
    // Checked first, all of them, so a bad one saves nothing (as the server's transaction)
    const checked = list.map((b, i) => {
      const r = checkMeasurement(b, now)
      if (!r.ok) throw fail(400, 'invalid', batch ? `measurement ${i}: ${r.problem}` : r.problem, r.field)
      return r.m
    })
    const sourceOf = (m: { source: string; sourceRef: string | null }) => (m.sourceRef ? `${m.source} ${m.sourceRef}` : '')
    const byId = new Map<string, Stored>(), bySource = new Map<string, Stored>()
    const keep = (m: Stored) => { byId.set(m.id, m); if (m.sourceRef) bySource.set(sourceOf(m), m) }
    for (const m of await kv.all<Stored>('measurements')) keep(m)
    const ops: Op[] = []
    const out = checked.map((m): [Stored, boolean] => {
      const same = (m.id && byId.get(m.id)) || bySource.get(sourceOf(m))
      if (same) return [same, false]
      const s: Stored = { ...m, id: m.id ?? crypto.randomUUID(), createdAt: now, updatedAt: now, deletedAt: null }
      keep(s)
      ops.push({ store: 'measurements', key: s.id, value: s })
      return [s, true]
    })
    await kv.write(ops)
    return out
  }

  /** Those rows of a store changed together, by [change]. */
  async function changeAll<T extends { id: string }>(store: (typeof DATA)[number], rows: T[], change: Partial<T>) {
    await kv.write(rows.map(r => ({ store, key: r.id, value: { ...r, ...change } })))
  }
  type Row = { id: string; updatedAt: number; deletedAt: number | null }
  const rowsOf = async (store: (typeof DATA)[number], ids: string[]) => (await Promise.all(ids.map(id => kv.get<Row>(store, id)))).filter(r => r !== undefined)
  /** Marked as deleted: a tombstone, for what is read again from its source, and for an undo. */
  async function bury(store: (typeof DATA)[number], ids: string[]) {
    const now = Date.now()
    const rows = (await rowsOf(store, ids)).filter(r => !r.deletedAt)
    await changeAll(store, rows, { deletedAt: now, updatedAt: now })
    return { deleted: rows.map(r => r.id) }
  }
  async function dig(store: (typeof DATA)[number], ids: string[]) {
    const rows = (await rowsOf(store, ids)).filter(r => r.deletedAt)
    await changeAll(store, rows, { deletedAt: null, updatedAt: Date.now() })
    return { restored: rows.length }
  }

  const sessionView = ({ deletedAt: _, ...s }: StoredSession): Session => s
  const liveSessions = async () => (await kv.all<StoredSession>('sessions')).filter(s => !s.deletedAt)

  /** As api/sessions.js shown(): without what another app noticed by itself over one of ours. */
  const shownSessions = async () => withoutCopies(await liveSessions())

  /** As api/sessions.js saveMany(): one session however many ways it arrives (core/sessions.ts sessionDecision). */
  async function saveSessions(list: unknown[], now: number, prune: { source: string; from: number; to: number } | null) {
    const checked = list.map((b, i) => {
      const r = checkSession(b, now)
      if (!r.ok) throw fail(400, 'invalid', `session ${i}: ${r.problem}`, r.field)
      return r.s
    })
    const all = new Map((await kv.all<StoredSession>('sessions')).map(s => [s.id, s]))
    const changed = new Set<string>()
    const put = (s: StoredSession) => { all.set(s.id, s); changed.add(s.id) }
    const out: [StoredSession, boolean][] = []
    for (const s of checked) {
      if (s.id && all.has(s.id)) { out.push([all.get(s.id)!, false]); continue }
      const rows = [...all.values()]
      const same = s.sourceRef ? rows.find(x => x.source === s.source && x.sourceRef === s.sourceRef) : null
      const sameApp = s.appRef ? rows.filter(x => x.appRef === s.appRef && !x.deletedAt).sort((a, b) => b.updatedAt - a.updatedAt)[0] : null
      const near = s.appRef ? null : rows.filter(x => !x.deletedAt && x.origin === s.origin && x.sport === s.sport && Math.abs(x.start - s.start) <= 120_000)
        .sort((a, b) => Math.abs(a.start - s.start) - Math.abs(b.start - s.start))[0]
      const d = sessionDecision(s, { same, sameApp, near })
      if (d.action === 'exists' || d.action === 'skip') { out.push([all.get(d.id)!, false]); continue }
      if (d.action === 'update') {
        const r = all.get(d.id)!
        const { id: _, ...fields } = s
        const next = { ...r, ...fields, id: r.id }
        if (JSON.stringify(sessionView(next)) !== JSON.stringify(sessionView(r))) put({ ...next, updatedAt: now })
        out.push([all.get(d.id)!, false])
        continue
      }
      if (d.supersede) put({ ...all.get(d.supersede)!, deletedAt: now, updatedAt: now })
      const row: StoredSession = { ...s, id: s.id ?? crypto.randomUUID(), createdAt: now, updatedAt: now, deletedAt: null }
      put(row)
      out.push([row, true])
    }
    let pruned = 0
    if (prune) {
      const sent = new Set(checked.filter(s => s.source === prune.source).map(s => s.sourceRef))
      for (const r of [...all.values()]) {
        if (r.source === prune.source && !r.deletedAt && r.start >= prune.from && r.start <= prune.to && !sent.has(r.sourceRef)) {
          put({ ...r, deletedAt: now, updatedAt: now }); pruned++
        }
      }
    }
    await kv.write([...changed].map(id => ({ store: 'sessions', key: id, value: all.get(id) })))
    return { out, pruned }
  }

  /** The curves of those days, read by their key (metric|day|device) so that years of them are not opened at once. */
  async function curvesIn(from: string, to: string, metric?: string | null): Promise<StoredCurve[]> {
    const keys = (await kv.keys('curves')).filter(k => { const [m, day] = k.split('|'); return (!metric || m === metric) && day >= from && day <= to })
    return (await Promise.all(keys.map(k => kv.get<StoredCurve>('curves', k)))).filter(c => c !== undefined)
  }
  const pointsOf = async (c: StoredCurve) => c.points ?? kv.get<Point[]>('points', curveKey(c))
  /** With their points; those whose points are not here are left out. */
  const drawn = async (list: StoredCurve[]) => (await Promise.all(list.map(async ({ stale: _, ...c }) => ({ ...c, points: await pointsOf(c) }))))
    .filter((c): c is Curve & { points: Point[] } => c.points !== undefined)
  const figures = ({ points: _p, stale: _s, ...c }: StoredCurve): Curve => c
  const liveSleeps = async (from: string, to: string) => (await kv.all<StoredSleep>('sleeps')).filter(s => !s.deletedAt && s.day >= from && s.day <= to)
    .sort((a, b) => a.start - b.start).map(({ deletedAt: _, ...s }): Sleep => s)
  /** The nights of those days, corrected by the pulse and the app's open minutes of them and the day before (core/sleep.ts). */
  const nightsOf = async (from: string, to: string) => {
    const curves = await drawn((await Promise.all(['hr', 'awake'].map(m => curvesIn(dayBefore(from), to, m)))).flat())
    return nights(await liveSleeps(from, to), evidenceOf(curves))
  }
  const dayRange = (q: URLSearchParams): [string, string] => {
    const r: [string, string] = [q.get('from') ?? '1990-01-01', q.get('to') ?? '9999-12-31']
    if (!r.every(d => /^\d{4}-\d{2}-\d{2}$/.test(d))) throw fail(400, 'invalid', 'from and to are YYYY-MM-DD')
    return r
  }
  /** As api/sessions.js daysOf(): the days with the band's steps. */
  async function daysWithBand(from: string, to: string) {
    const days = (await kv.all<DailyActivity>('daily')).filter(d => d.day >= from && d.day <= to).map(d => ({ ...d, totalKcal: d.totalKcal ?? null }))
    // The points are for the days with both. One whose points are not here cannot be laid over the other: the higher of the two
    const counted = new Map<string, StoredCurve[]>()
    for (const c of (await Promise.all(['steps', 'steps_hc'].map(m => curvesIn(from, to, m)))).flat()) counted.set(c.day, [...counted.get(c.day) ?? [], c])
    const points = new Map<StoredCurve, Point[]>()
    const list = (await Promise.all([...counted.values()].map(async of => {
      if (new Set(of.map(c => c.metric)).size < 2) return of
      const has = await Promise.all(of.map(pointsOf))
      if (has.some(p => !p)) return [of.reduce((a, b) => (b.sum > a.sum ? b : a))]
      of.forEach((c, i) => points.set(c, has[i]!))
      return of
    }))).flat()
    return withBandSteps(days, stepsOfDays(list, c => points.get(c)!))
  }

  const idList = (body: any): string[] => {
    if (!Array.isArray(body?.ids) || !body.ids.length || body.ids.length > 5000) throw fail(400, 'invalid', 'from 1 to 5000 ids')
    return [...new Set<string>(body.ids)]
  }

  const routes: Record<string, Handler> = {
    'GET /api/config': async () => ({ inviteOnly: false, passwordLogin: false, local: true }),
    'GET /api/me': async () => ({ user: LOCAL_USER }),
    'POST /api/logout': async () => undefined,

    'GET /api/v1/profile': async () => profileView(await fields()),
    'PUT /api/v1/profile': async (_p, _q, body) => {
      const r = checkProfilePatch(body ?? {})
      if (!r.ok) throw fail(400, 'invalid', r.problem, r.field)
      await kv.put('meta', 'profile', { ...(await fields()), ...r.patch, updatedAt: Date.now() })
      // As the server: weigh-ins with an impedance follow a new method or what its formulas need
      let recomputed = 0
      if (COMPOSITION_FIELDS.some(k => k in r.patch)) {
        const p = await fields()
        const ops: Op[] = []
        for (const m of await kv.all<Stored>('measurements')) {
          if (m.type !== 'weight' || (m.value as WeightValue).impedance === undefined) continue
          const value = withComposition(m.value as WeightValue, p, m.at)
          if (JSON.stringify(value) !== JSON.stringify(m.value)) ops.push({ store: 'measurements', key: m.id, value: { ...m, value, updatedAt: Date.now() } })
        }
        await kv.write(ops)
        recomputed = ops.length
      }
      return { ...profileView(await fields()), recomputed }
    },

    'GET /api/v1/measurements': async (_p, q) => {
      const type = q.get('type')
      if (type && !isType(type)) throw fail(400, 'invalid', `type must be one of ${TYPES.join(', ')}`)
      const n = (k: string) => (q.has(k) ? Number(q.get(k)) : null)
      const [from, to, before] = [n('from'), n('to'), n('before')]
      const limit = Math.min(1000, Math.max(1, n('limit') ?? 200))
      const list = (await live())
        .filter(m => (!type || m.type === type) && (from === null || m.at >= from) && (to === null || m.at <= to) && (before === null || m.at < before))
        .sort((a, b) => b.at - a.at)
      return { measurements: list.slice(0, limit).map(view), more: list.length > limit }
    },

    'POST /api/v1/measurements': async (_p, _q, body) => {
      const batch = Array.isArray(body?.measurements)
      const list: unknown[] = batch ? body.measurements : [body]
      if (!list.length || list.length > 500) throw fail(400, 'invalid', 'from 1 to 500 measurements')
      const out = await save(list, Date.now(), batch)
      if (!batch) return view(out[0][0])
      const created = out.filter(([, c]) => c).length
      return { measurements: out.map(([m]) => view(m)), created, existing: out.length - created }
    },

    'GET /api/v1/measurements/:id': async ({ id }) => {
      const m = await kv.get<Stored>('measurements', id)
      if (!m || m.deletedAt) throw notFound()
      return view(m)
    },

    'PATCH /api/v1/measurements/:id': async ({ id }, _q, body) => {
      const m = await kv.get<Stored>('measurements', id)
      if (!m || m.deletedAt) throw notFound()
      const r = checkMeasurement({ type: m.type, at: body?.at ?? m.at, tz: body?.tz !== undefined ? body.tz : m.tz, value: body?.value ?? m.value, note: body?.note ?? m.note })
      if (!r.ok) throw fail(400, 'invalid', r.problem, r.field)
      const next: Stored = { ...m, at: r.m.at, tz: r.m.tz, value: r.m.value, note: r.m.note, updatedAt: Date.now() }
      await kv.put('measurements', id, next)
      return view(next)
    },

    'DELETE /api/v1/measurements/:id': async ({ id }) => {
      const m = await kv.get<Stored>('measurements', id)
      if (!m || m.deletedAt) throw notFound()
      await kv.put('measurements', id, { ...m, deletedAt: Date.now(), updatedAt: Date.now() })
    },

    'POST /api/v1/measurements/delete': async (_p, _q, body) => {
      const now = Date.now()
      let list: Stored[]
      if (Array.isArray(body?.ids)) {
        if (!body.ids.length || body.ids.length > 5000) throw fail(400, 'invalid', 'from 1 to 5000 ids')
        const ids = new Set<string>(body.ids)
        list = (await live()).filter(m => ids.has(m.id))
      } else {
        const { type = null, from, to } = body ?? {}
        if (type !== null && !isType(type)) throw fail(400, 'invalid', `type must be one of ${TYPES.join(', ')}`)
        if (!Number.isFinite(from) || !Number.isFinite(to) || from > to) throw fail(400, 'invalid', 'from and to are epoch milliseconds, from before to')
        list = (await live()).filter(m => (type === null || m.type === type) && m.at >= from && m.at <= to)
      }
      await changeAll('measurements', list, { deletedAt: now, updatedAt: now })
      return { deleted: list.map(m => m.id) }
    },

    'POST /api/v1/measurements/restore': async (_p, _q, body) => {
      if (!Array.isArray(body?.ids) || !body.ids.length || body.ids.length > 5000) throw fail(400, 'invalid', 'from 1 to 5000 ids')
      return dig('measurements', body.ids.filter((x: unknown) => typeof x === 'string'))
    },

    'GET /api/v1/sessions': async (_p, q) => {
      const sport = q.get('sport')
      if (sport && !isSport(sport)) throw fail(400, 'invalid', `sport must be one of ${SPORTS.join(', ')}`)
      const n = (k: string) => (q.has(k) ? Number(q.get(k)) : null)
      const [from, to, before] = [n('from'), n('to'), n('before')]
      const limit = Math.min(1000, Math.max(1, n('limit') ?? 200))
      const list = (await shownSessions())
        .filter(s => (!sport || s.sport === sport) && (from === null || s.start >= from) && (to === null || s.start <= to) && (before === null || s.start < before))
        .sort((a, b) => b.start - a.start)
      return { sessions: list.slice(0, limit).map(sessionView), more: list.length > limit }
    },

    'POST /api/v1/sessions': async (_p, _q, body) => {
      if (!Array.isArray(body?.sessions) || body.sessions.length > 500) throw fail(400, 'invalid', 'up to 500 sessions')
      const p = body.prune
      if (p != null && (p.source !== 'healthconnect' || !Number.isFinite(p.from) || !Number.isFinite(p.to) || p.from > p.to)) {
        throw fail(400, 'invalid', 'prune is { source: healthconnect, from, to }')
      }
      const { out, pruned } = await saveSessions(body.sessions, Date.now(), p ?? null)
      const created = out.filter(([, c]) => c).length
      return { sessions: out.map(([s]) => sessionView(s)), created, existing: out.length - created, pruned }
    },

    'GET /api/v1/sessions/:id': async ({ id }) => {
      const s = await kv.get<StoredSession>('sessions', id)
      if (!s || s.deletedAt) throw fail(404, 'not-found', 'no such session')
      return sessionView(s)
    },

    'POST /api/v1/sessions/delete': async (_p, _q, body) => bury('sessions', idList(body)),
    'POST /api/v1/sessions/restore': async (_p, _q, body) => dig('sessions', idList(body)),

    'PUT /api/v1/daily': async (_p, _q, body) => {
      if (!Array.isArray(body?.days) || body.days.length > 2000) throw fail(400, 'invalid', 'up to 2000 days')
      const days = body.days.map((b: unknown, i: number) => {
        const r = checkDaily(b)
        if (!r.ok) throw fail(400, 'invalid', `day ${i}: ${r.problem}`)
        return r.d
      })
      const now = Date.now()
      await kv.write(days.map((d: DailyActivity) => ({ store: 'daily', key: d.day, value: { ...d, updatedAt: now } })))
      return { saved: days.length }
    },

    'GET /api/v1/daily': async (_p, q) => {
      const from = q.get('from') ?? '1990-01-01'
      const to = q.get('to') ?? '9999-12-31'
      const days = (await kv.all<DailyActivity>('daily')).filter(d => d.day >= from && d.day <= to).sort((a, b) => a.day.localeCompare(b.day))
      const tz = q.get('tz')
      if (!tz) return { days }
      if (!validZone(tz)) throw fail(400, 'invalid', 'tz must be an IANA time zone')
      const weighIns = (await live()).filter(m => m.type === 'weight').map(view)
      return { days: energyFor(await daysWithBand(from, to), (await shownSessions()).map(sessionView), weighIns, await fields(), tz, Date.now(), { from, to }) }
    },

    'GET /api/v1/activity': async (_p, q) => {
      const tz = q.get('tz') || 'UTC'
      if (!validZone(tz)) throw fail(400, 'invalid', 'tz must be an IANA time zone')
      const now = Date.now()
      const today = dayOf(now, tz)
      const sessions = (await shownSessions()).filter(s => s.start >= now - 9 * DAY).map(sessionView)
      const range = { from: shiftDay(today, -7), to: today }
      const stored = await daysWithBand(range.from, range.to)
      const weighIns = (await live()).filter(m => m.type === 'weight').map(view).sort((a, b) => a.at - b.at)
      const p = await fields()
      const days = energyFor(stored, sessions, weighIns, p, tz, now, range)
      return activitySummary(sessions, days, today, (at, z) => dayOf(at, z || tz), { bmr: bmrOn(now, weighIns, p), activityLevel: p.activityLevel })
    },

    // Lab tests, as api/labs.js. Reading a PDF needs the server (pdftotext): on the phone alone they are typed in
    'GET /api/v1/labs': async () => {
      const list = (await kv.all<StoredLab>('labs')).filter(r => !r.deletedAt)
      return { reports: list.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt).map(({ deletedAt: _, ...r }) => r) }
    },
    'POST /api/v1/labs/read': async () => { throw fail(501, 'needs-server', 'reading a PDF needs a server') },
    'POST /api/v1/labs': async (_p, _q, body) => {
      const c = checkLabReport(body)
      if (!c.ok) throw fail(400, 'invalid', c.problem)
      if (c.r.id) {
        const same = await kv.get<StoredLab>('labs', c.r.id)
        if (same) { const { deletedAt: _, ...view } = same; return view }
      }
      const now = Date.now()
      const r = { ...c.r, id: c.r.id ?? crypto.randomUUID(), createdAt: now, updatedAt: now, deletedAt: null }
      await kv.put('labs', r.id, r)
      const { deletedAt: _, ...view } = r
      return view
    },
    'GET /api/v1/labs/:id': async ({ id }) => {
      const r = await kv.get<StoredLab>('labs', id)
      if (!r || r.deletedAt) throw fail(404, 'not-found', 'no such report')
      const { deletedAt: _, ...view } = r
      return view
    },
    'PUT /api/v1/labs/:id': async ({ id }, _q, body) => {
      const old = await kv.get<StoredLab>('labs', id)
      if (!old || old.deletedAt) throw fail(404, 'not-found', 'no such report')
      const c = checkLabReport({ ...(body ?? {}), id: undefined })
      if (!c.ok) throw fail(400, 'invalid', c.problem)
      const next = { ...old, date: c.r.date, title: c.r.title, note: c.r.note, results: c.r.results, updatedAt: Date.now() }
      await kv.put('labs', id, next)
      const { deletedAt: _, ...view } = next
      return view
    },
    'POST /api/v1/labs/delete': async (_p, _q, body) => bury('labs', idList(body)),
    'POST /api/v1/labs/restore': async (_p, _q, body) => dig('labs', idList(body)),

    // ECG strips, as api/ecg.js: analysed when they come in
    'GET /api/v1/ecg': async (_p, q) => {
      const limit = Math.min(1000, Math.max(1, Number(q.get('limit')) || 200))
      const list = (await kv.all<StoredEcg>('ecg')).filter(e => !e.deletedAt).sort((a, b) => b.start - a.start).slice(0, limit)
      return { strips: list.map(({ samples: _s, deletedAt: _d, ...e }) => e) }
    },
    'POST /api/v1/ecg': async (_p, _q, body) => {
      const c = checkEcg(body)
      if (!c.ok) throw fail(400, 'invalid', c.problem, c.field)
      const e = c.e
      if (e.id) {
        const same = await kv.get<StoredEcg>('ecg', e.id)
        if (same) { const { samples: _s, deletedAt: _d, ...v } = same; return v }
      }
      const now = Date.now()
      const row: StoredEcg = {
        id: e.id ?? crypto.randomUUID(), start: e.start, durationMs: Math.round(e.samples.length * 1000 / e.hz), hz: e.hz, unitUv: e.unitUv,
        lead: e.lead, source: e.source, device: e.device, note: e.note, leadOff: e.leadOff, summary: analyseEcg(e.samples, e.hz, e.unitUv, e.leadOff),
        createdAt: now, updatedAt: now, deletedAt: null,
      }
      await kv.write([{ store: 'ecg', key: row.id, value: row }, { store: 'samples', key: row.id, value: encodeSamples(e.samples) }])
      const { samples: _s, deletedAt: _d, ...v } = row
      return v
    },
    'GET /api/v1/ecg/:id': async ({ id }) => {
      const e = await kv.get<StoredEcg>('ecg', id)
      if (!e || e.deletedAt) throw fail(404, 'not-found', 'no such strip')
      const { deletedAt: _, ...v } = e
      const samples = e.samples ?? await kv.get<string>('samples', id)
      if (samples === undefined) throw fail(404, 'no-samples', 'the samples of that strip are not here')
      return { ...v, samples }
    },
    'PATCH /api/v1/ecg/:id': async ({ id }, _q, body) => {
      const e = await kv.get<StoredEcg>('ecg', id)
      if (!e || e.deletedAt) throw fail(404, 'not-found', 'no such strip')
      const next = { ...e, note: String(body?.note ?? '').trim().slice(0, 500), updatedAt: Date.now() }
      await kv.put('ecg', id, next)
      const { samples: _s, deletedAt: _d, ...v } = next
      return v
    },
    'POST /api/v1/ecg/delete': async (_p, _q, body) => bury('ecg', idList(body)),
    'POST /api/v1/ecg/restore': async (_p, _q, body) => dig('ecg', idList(body)),

    // What a band measures, as api/vitals.js
    'PUT /api/v1/curves': async (_p, _q, body) => {
      if (!Array.isArray(body?.curves) || body.curves.length > 100) throw fail(400, 'invalid', 'up to 100 curves')
      const now = Date.now()
      const list = body.curves.map((b: unknown, i: number) => {
        const r = checkCurve(b, now)
        if (!r.ok) throw fail(400, 'invalid', `curve ${i}: ${r.problem}`)
        return r.c
      })
      // A day may come in several pieces: each goes over what the one before left
      const rows = new Map<string, StoredCurve>(), laid = new Map<string, Point[]>()
      for (const c of list) {
        for (const [day, points] of byDay(c.points, c.tz)) {
          const key = curveKey({ metric: c.metric, day, device: c.device })
          const old = rows.get(key) ?? await kv.get<StoredCurve>('curves', key)
          const was = laid.get(key) ?? (old && await pointsOf(old))
          const m = mergeDay(old && was ? { tz: old.tz, points: was } : null, { tz: c.tz, points })
          if (was && JSON.stringify(was) === JSON.stringify(m.points)) continue
          rows.set(key, { metric: c.metric, day, device: c.device, tz: m.tz, ...curveStats(m.points), updatedAt: now, ...(old && (!was || old.stale) ? { stale: true } : {}) })
          laid.set(key, m.points)
        }
      }
      await kv.write([...rows].flatMap(([key, value]) => [{ store: 'curves', key, value }, { store: 'points', key, value: laid.get(key) }] satisfies Op[]))
      return { changed: rows.size }
    },
    'GET /api/v1/curves': async (_p, q) => {
      const rows = (await curvesIn(...dayRange(q), q.get('metric'))).sort((a, b) => a.day.localeCompare(b.day) || a.metric.localeCompare(b.metric) || a.device.localeCompare(b.device))
      const curves = q.get('all') === '1' ? rows : bestCurves(rows)
      return { curves: q.get('points') === '0' ? curves.map(figures) : await drawn(curves) }
    },
    'POST /api/v1/sleeps': async (_p, _q, body) => {
      if (!Array.isArray(body?.sleeps) || body.sleeps.length > 500) throw fail(400, 'invalid', 'up to 500 sleeps')
      const now = Date.now()
      const list = body.sleeps.map((b: unknown, i: number) => {
        const r = checkSleep(b, now)
        if (!r.ok) throw fail(400, 'invalid', `sleep ${i}: ${r.problem}`)
        return r.s
      })
      const all = new Map((await kv.all<StoredSleep>('sleeps')).map(s => [s.id, s]))
      const n = { created: 0, updated: 0, existing: 0, ids: [] as string[] }
      const changed = new Set<string>()
      const counted = (what: 'created' | 'updated' | 'existing', id: string) => { n[what]++; n.ids.push(id) }
      for (const s of list) {
        if (s.id && all.has(s.id)) { counted('existing', s.id); continue }
        const d = sleepDecision(s, [...all.values()].filter(x => x.device === s.device))
        if (d.action === 'skip') { counted('existing', d.id); continue }
        const old = d.action === 'update' ? all.get(d.id)! : null
        if (d.action === 'update') {
          for (const id of d.drop) { all.delete(id); changed.add(id) }
          if (!d.drop.length && old!.start === s.start && old!.end === s.end && JSON.stringify(old!.stages) === JSON.stringify(s.stages)) { counted('existing', d.id); continue }
        }
        // The band read again leaves the person's own times as they were
        const row: StoredSleep = { ...s, own: old ? old.own ?? null : s.own ?? null, id: old?.id ?? s.id ?? crypto.randomUUID(), createdAt: old?.createdAt ?? now, updatedAt: now, deletedAt: null }
        all.set(row.id, row)
        changed.add(row.id)
        counted(old ? 'updated' : 'created', row.id)
      }
      await kv.write([...changed].map(id => ({ store: 'sleeps', key: id, value: all.get(id) })))
      return n
    },
    'GET /api/v1/sleeps': async (_p, q) => {
      const [from, to] = dayRange(q)
      return q.get('all') === '1' ? { sleeps: await liveSleeps(from, to) } : { nights: await nightsOf(from, to) }
    },
    'POST /api/v1/sleeps/times': async (_p, _q, body) => {
      const own = checkOwn(body?.own)
      if (!own.ok) throw fail(400, 'invalid', own.problem)
      const rows = (await rowsOf('sleeps', idList(body)) as StoredSleep[]).filter(s => !s.deletedAt)
      await changeAll('sleeps', rows, { own: own.own, updatedAt: Date.now() })
      return { changed: rows.length }
    },
    'POST /api/v1/sleeps/delete': async (_p, _q, body) => bury('sleeps', idList(body)),
    'POST /api/v1/sleeps/restore': async (_p, _q, body) => dig('sleeps', idList(body)),
    'GET /api/v1/vitals': async () => {
      const last = new Map<string, string>()
      for (const k of await kv.keys('curves')) { const [m, day] = k.split('|'); if (day > (last.get(m) ?? '')) last.set(m, day) }
      const curves = (await Promise.all([...last].map(([m, day]) => curvesIn(day, day, m)))).flat()
      const lastDay = (await liveSleeps('1990-01-01', '9999-12-31')).reduce((d, s) => (s.day > d ? s.day : d), '')
      return vitals(lastDay ? (await nightsOf(lastDay, lastDay)).at(-1) ?? null : null, bestCurves(await drawn(curves)))
    },
    'POST /api/v1/bands/delete': async (_p, _q, body) => {
      const device = body?.device
      if (typeof device !== 'string' || !device) throw fail(400, 'invalid', 'device is the name of a band')
      const keys = (await kv.keys('curves')).filter(k => k.split('|').slice(2).join('|') === device)
      const sleeps = (await kv.all<StoredSleep>('sleeps')).filter(s => s.device === device)
      await kv.write([...keys.flatMap(key => [{ store: 'curves', key }, { store: 'points', key }] satisfies Op[]), ...sleeps.map(s => ({ store: 'sleeps' as const, key: s.id }))])
      return { curves: keys.length, sleeps: sleeps.length }
    },

    'GET /api/v1/summary': async () => {
      const now = Date.now()
      return summarise((await live()).filter(m => m.at >= now - 90 * DAY).map(view), await fields(), now)
    },
  }

  const match = router(routes)

  const call: Call = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
    const url = new URL(path, 'http://local')
    const m = match(method, url.pathname)
    if (!m) throw fail(404, 'not-found', 'no such route')
    if ('methodNotAllowed' in m) throw fail(405, 'method', 'method not allowed')
    // As if it had gone over the network: nobody holds on to what is stored
    const out = await m.handler(m.params, url.searchParams, body === undefined ? undefined : structuredClone(body))
    return (out === undefined ? null : out) as T
  }

  return {
    call,
    routes: match.keys,
    /** Whether it has that route. */
    has: (method: string, path: string) => { const m = match(method, new URL(path, 'http://local').pathname); return !!m && 'handler' in m },
    /** Anything kept here that a server doesn't have yet. */
    async hasData() {
      for (const s of DATA) if ((await kv.keys(s)).length) return true
      return !!(await kv.get<ProfileFields>('meta', 'profile'))?.updatedAt
    },
    /** Everything gone (it is on a server now). */
    async clear() {
      for (const s of ['meta', ...DATA, 'points', 'samples'] as const) await kv.clear(s)
    },
  }
}

export type Local = ReturnType<typeof createLocal>
