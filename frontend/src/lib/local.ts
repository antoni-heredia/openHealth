// Standalone mode: the phone app without a server. It answers the api's own routes from the phone's storage
// (lib/kv.ts) with the server's checks and summary (core/), so every screen works the same. Connecting a server later
// moves everything there (lib/sync.ts).

import { ApiError, type Call, type User } from '../endpoints.ts'
import type { Kv } from './kv.ts'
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
import { bestCurves, byDay, checkCurve, curveStats, mergeDay, stepsOfDays, withBandSteps, type Curve, type Point } from '../../../core/curves.ts'
import { checkOwn, checkSleep, dayBefore, evidenceOf, nights, sleepDecision, type Sleep } from '../../../core/sleep.ts'
import { vitals } from '../../../core/vitals.ts'

/** An ECG strip as the phone keeps it: as the server answers it, its samples (base64) beside it, and its tombstone. */
type StoredEcg = {
  id: string; start: number; durationMs: number; hz: number; unitUv: number; lead: string; source: string; device: string | null
  note: string; leadOff: number; summary: EcgSummary; createdAt: number; updatedAt: number; samples: string; deletedAt: number | null
}

type StoredCurve = Curve & { points: Point[] }
type StoredSleep = Sleep & { deletedAt: number | null }

/** Who uses a phone on its own: nobody to name. */
export const LOCAL_USER: User = { id: 'local', handle: '', displayName: '', role: 'member' }

/** A reading as the phone keeps it: the server's view plus its tombstone. */
type Stored = Measurement & { deletedAt: number | null }

type Handler = (p: Params, q: URLSearchParams, body: any) => Promise<unknown>

/** A session as the phone keeps it: the server's view plus its tombstone. */
type StoredSession = Session & { deletedAt: number | null }

const fail = (status: number, code: string, message: string, field?: string) => new ApiError(status, code, message, field)
const notFound = () => fail(404, 'not-found', 'no such reading')
const DAY = 86400_000
/** What a server would have too: moved there when one is connected (lib/sync.ts). */
const DATA = ['measurements', 'sessions', 'daily', 'labs', 'ecg', 'curves', 'sleeps'] as const

export function createLocal(kv: Kv) {
  const fields = async (): Promise<ProfileFields> => ({ ...BLANK_PROFILE, ...(await kv.get<ProfileFields>('meta', 'profile')) })
  const view = ({ deletedAt: _, ...m }: Stored): Measurement => m
  const live = async () => (await kv.all<Stored>('measurements')).filter(m => !m.deletedAt)

  /** As api/measurements.js save(): the same id, or the same source and source id, is the same reading. */
  async function save(b: unknown, now: number, index?: number): Promise<[Stored, boolean]> {
    const r = checkMeasurement(b, now)
    if (!r.ok) throw fail(400, 'invalid', index === undefined ? r.problem : `measurement ${index}: ${r.problem}`, r.field)
    const m = r.m
    if (m.id) {
      const same = await kv.get<Stored>('measurements', m.id)
      if (same) return [same, false]
    }
    if (m.sourceRef) {
      const same = (await kv.all<Stored>('measurements')).find(x => x.source === m.source && x.sourceRef === m.sourceRef)
      if (same) return [same, false]
    }
    const s: Stored = { ...m, id: m.id ?? crypto.randomUUID(), createdAt: now, updatedAt: now, deletedAt: null }
    await kv.put('measurements', s.id, s)
    return [s, true]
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
    const put = async (s: StoredSession) => { all.set(s.id, s); await kv.put('sessions', s.id, s) }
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
        if (JSON.stringify(sessionView(next)) !== JSON.stringify(sessionView(r))) await put({ ...next, updatedAt: now })
        out.push([all.get(d.id)!, false])
        continue
      }
      if (d.supersede) await put({ ...all.get(d.supersede)!, deletedAt: now, updatedAt: now })
      const row: StoredSession = { ...s, id: s.id ?? crypto.randomUUID(), createdAt: now, updatedAt: now, deletedAt: null }
      await put(row)
      out.push([row, true])
    }
    let pruned = 0
    if (prune) {
      const sent = new Set(checked.filter(s => s.source === prune.source).map(s => s.sourceRef))
      for (const r of [...all.values()]) {
        if (r.source === prune.source && !r.deletedAt && r.start >= prune.from && r.start <= prune.to && !sent.has(r.sourceRef)) {
          await put({ ...r, deletedAt: now, updatedAt: now }); pruned++
        }
      }
    }
    return { out, pruned }
  }

  /** The curves of those days, read by their key (metric|day|device) so that years of them are not opened at once. */
  async function curvesIn(from: string, to: string, metric?: string | null): Promise<StoredCurve[]> {
    const keys = (await kv.keys('curves')).filter(k => { const [m, day] = k.split('|'); return (!metric || m === metric) && day >= from && day <= to })
    return (await Promise.all(keys.map(k => kv.get<StoredCurve>('curves', k)))).filter(c => c !== undefined)
  }
  const liveSleeps = async (from: string, to: string) => (await kv.all<StoredSleep>('sleeps')).filter(s => !s.deletedAt && s.day >= from && s.day <= to)
    .sort((a, b) => a.start - b.start).map(({ deletedAt: _, ...s }): Sleep => s)
  /** The nights of those days, corrected by the pulse and the app's open minutes of them and the day before (core/sleep.ts). */
  const nightsOf = async (from: string, to: string) => {
    const curves = (await Promise.all(['hr', 'awake'].map(m => curvesIn(dayBefore(from), to, m)))).flat()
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
    const counted = (await Promise.all(['steps', 'steps_hc'].map(m => curvesIn(from, to, m)))).flat()
    return withBandSteps(days, stepsOfDays(counted, c => c.points))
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
        for (const m of await kv.all<Stored>('measurements')) {
          if (m.type !== 'weight' || (m.value as WeightValue).impedance === undefined) continue
          const value = withComposition(m.value as WeightValue, p, m.at)
          if (JSON.stringify(value) !== JSON.stringify(m.value)) { await kv.put('measurements', m.id, { ...m, value, updatedAt: Date.now() }); recomputed++ }
        }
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
      const now = Date.now()
      // Checked first, all of them, so a bad one saves nothing (as the server's transaction)
      list.forEach((b, i) => { const r = checkMeasurement(b, now); if (!r.ok) throw fail(400, 'invalid', batch ? `measurement ${i}: ${r.problem}` : r.problem, r.field) })
      const out: [Stored, boolean][] = []
      for (let i = 0; i < list.length; i++) out.push(await save(list[i], now, batch ? i : undefined))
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
      for (const m of list) await kv.put('measurements', m.id, { ...m, deletedAt: now, updatedAt: now })
      return { deleted: list.map(m => m.id) }
    },

    'POST /api/v1/measurements/restore': async (_p, _q, body) => {
      if (!Array.isArray(body?.ids) || !body.ids.length || body.ids.length > 5000) throw fail(400, 'invalid', 'from 1 to 5000 ids')
      let restored = 0
      for (const id of body.ids) {
        const m = typeof id === 'string' ? await kv.get<Stored>('measurements', id) : undefined
        if (m?.deletedAt) { await kv.put('measurements', id, { ...m, deletedAt: null, updatedAt: Date.now() }); restored++ }
      }
      return { restored }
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

    'POST /api/v1/sessions/delete': async (_p, _q, body) => {
      const ids = new Set(idList(body))
      const now = Date.now()
      const list = (await liveSessions()).filter(s => ids.has(s.id))
      for (const s of list) await kv.put('sessions', s.id, { ...s, deletedAt: now, updatedAt: now })
      return { deleted: list.map(s => s.id) }
    },

    'POST /api/v1/sessions/restore': async (_p, _q, body) => {
      let restored = 0
      for (const id of idList(body)) {
        const s = await kv.get<StoredSession>('sessions', id)
        if (s?.deletedAt) { await kv.put('sessions', id, { ...s, deletedAt: null, updatedAt: Date.now() }); restored++ }
      }
      return { restored }
    },

    'PUT /api/v1/daily': async (_p, _q, body) => {
      if (!Array.isArray(body?.days) || body.days.length > 2000) throw fail(400, 'invalid', 'up to 2000 days')
      const days = body.days.map((b: unknown, i: number) => {
        const r = checkDaily(b)
        if (!r.ok) throw fail(400, 'invalid', `day ${i}: ${r.problem}`)
        return r.d
      })
      const now = Date.now()
      for (const d of days) await kv.put('daily', d.day, { ...d, updatedAt: now })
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
      const list = (await kv.all<LabReport & { deletedAt: number | null }>('labs')).filter(r => !r.deletedAt)
      return { reports: list.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt).map(({ deletedAt: _, ...r }) => r) }
    },
    'POST /api/v1/labs/read': async () => { throw fail(501, 'needs-server', 'reading a PDF needs a server') },
    'POST /api/v1/labs': async (_p, _q, body) => {
      const c = checkLabReport(body)
      if (!c.ok) throw fail(400, 'invalid', c.problem)
      if (c.r.id) {
        const same = await kv.get<LabReport>('labs', c.r.id)
        if (same) return same
      }
      const now = Date.now()
      const r = { ...c.r, id: c.r.id ?? crypto.randomUUID(), createdAt: now, updatedAt: now, deletedAt: null }
      await kv.put('labs', r.id, r)
      const { deletedAt: _, ...view } = r
      return view
    },
    'GET /api/v1/labs/:id': async ({ id }) => {
      const r = await kv.get<LabReport & { deletedAt: number | null }>('labs', id)
      if (!r || r.deletedAt) throw fail(404, 'not-found', 'no such report')
      const { deletedAt: _, ...view } = r
      return view
    },
    'PUT /api/v1/labs/:id': async ({ id }, _q, body) => {
      const old = await kv.get<LabReport & { deletedAt: number | null }>('labs', id)
      if (!old || old.deletedAt) throw fail(404, 'not-found', 'no such report')
      const c = checkLabReport({ ...(body ?? {}), id: undefined })
      if (!c.ok) throw fail(400, 'invalid', c.problem)
      const next = { ...old, date: c.r.date, title: c.r.title, note: c.r.note, results: c.r.results, updatedAt: Date.now() }
      await kv.put('labs', id, next)
      const { deletedAt: _, ...view } = next
      return view
    },
    'POST /api/v1/labs/delete': async (_p, _q, body) => {
      const deleted: string[] = []
      for (const id of idList(body)) {
        const r = await kv.get<LabReport & { deletedAt: number | null }>('labs', id)
        if (r && !r.deletedAt) { await kv.put('labs', id, { ...r, deletedAt: Date.now(), updatedAt: Date.now() }); deleted.push(id) }
      }
      return { deleted }
    },
    'POST /api/v1/labs/restore': async (_p, _q, body) => {
      let restored = 0
      for (const id of idList(body)) {
        const r = await kv.get<LabReport & { deletedAt: number | null }>('labs', id)
        if (r?.deletedAt) { await kv.put('labs', id, { ...r, deletedAt: null, updatedAt: Date.now() }); restored++ }
      }
      return { restored }
    },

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
        createdAt: now, updatedAt: now, samples: encodeSamples(e.samples), deletedAt: null,
      }
      await kv.put('ecg', row.id, row)
      const { samples: _s, deletedAt: _d, ...v } = row
      return v
    },
    'GET /api/v1/ecg/:id': async ({ id }) => {
      const e = await kv.get<StoredEcg>('ecg', id)
      if (!e || e.deletedAt) throw fail(404, 'not-found', 'no such strip')
      const { deletedAt: _, ...v } = e
      return v
    },
    'PATCH /api/v1/ecg/:id': async ({ id }, _q, body) => {
      const e = await kv.get<StoredEcg>('ecg', id)
      if (!e || e.deletedAt) throw fail(404, 'not-found', 'no such strip')
      const next = { ...e, note: String(body?.note ?? '').trim().slice(0, 500), updatedAt: Date.now() }
      await kv.put('ecg', id, next)
      const { samples: _s, deletedAt: _d, ...v } = next
      return v
    },
    'POST /api/v1/ecg/delete': async (_p, _q, body) => {
      const deleted: string[] = []
      for (const id of idList(body)) {
        const e = await kv.get<StoredEcg>('ecg', id)
        if (e && !e.deletedAt) { await kv.put('ecg', id, { ...e, deletedAt: Date.now(), updatedAt: Date.now() }); deleted.push(id) }
      }
      return { deleted }
    },
    'POST /api/v1/ecg/restore': async (_p, _q, body) => {
      let restored = 0
      for (const id of idList(body)) {
        const e = await kv.get<StoredEcg>('ecg', id)
        if (e?.deletedAt) { await kv.put('ecg', id, { ...e, deletedAt: null, updatedAt: Date.now() }); restored++ }
      }
      return { restored }
    },

    // What a band measures, as api/vitals.js
    'PUT /api/v1/curves': async (_p, _q, body) => {
      if (!Array.isArray(body?.curves) || body.curves.length > 100) throw fail(400, 'invalid', 'up to 100 curves')
      const now = Date.now()
      const list = body.curves.map((b: unknown, i: number) => {
        const r = checkCurve(b, now)
        if (!r.ok) throw fail(400, 'invalid', `curve ${i}: ${r.problem}`)
        return r.c
      })
      let changed = 0
      for (const c of list) {
        for (const [day, points] of byDay(c.points, c.tz)) {
          const key = `${c.metric}|${day}|${c.device}`
          const old = await kv.get<StoredCurve>('curves', key)
          const m = mergeDay(old ?? null, { tz: c.tz, points })
          if (old && JSON.stringify(old.points) === JSON.stringify(m.points)) continue
          const row: StoredCurve = { metric: c.metric, day, device: c.device, tz: m.tz, ...curveStats(m.points), updatedAt: now, points: m.points }
          await kv.put('curves', key, row)
          changed++
        }
      }
      return { changed }
    },
    'GET /api/v1/curves': async (_p, q) => {
      const rows = (await curvesIn(...dayRange(q), q.get('metric'))).sort((a, b) => a.day.localeCompare(b.day) || a.metric.localeCompare(b.metric) || a.device.localeCompare(b.device))
      const curves = q.get('all') === '1' ? rows : bestCurves(rows)
      return { curves: q.get('points') === '0' ? curves.map(({ points: _, ...c }) => c) : curves }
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
      const n = { created: 0, updated: 0, existing: 0 }
      for (const s of list) {
        if (s.id && all.has(s.id)) { n.existing++; continue }
        const d = sleepDecision(s, [...all.values()].filter(x => x.device === s.device))
        if (d.action === 'skip') { n.existing++; continue }
        const old = d.action === 'update' ? all.get(d.id)! : null
        if (d.action === 'update') {
          for (const id of d.drop) { all.delete(id); await kv.del('sleeps', id) }
          if (!d.drop.length && old!.start === s.start && old!.end === s.end && JSON.stringify(old!.stages) === JSON.stringify(s.stages)) { n.existing++; continue }
        }
        // The band read again leaves the person's own times as they were
        const row: StoredSleep = { ...s, own: old ? old.own ?? null : s.own ?? null, id: old?.id ?? s.id ?? crypto.randomUUID(), createdAt: old?.createdAt ?? now, updatedAt: now, deletedAt: null }
        all.set(row.id, row)
        await kv.put('sleeps', row.id, row)
        if (old) n.updated++; else n.created++
      }
      return n
    },
    'GET /api/v1/sleeps': async (_p, q) => {
      const [from, to] = dayRange(q)
      return q.get('all') === '1' ? { sleeps: await liveSleeps(from, to) } : { nights: await nightsOf(from, to) }
    },
    'POST /api/v1/sleeps/times': async (_p, _q, body) => {
      const own = checkOwn(body?.own)
      if (!own.ok) throw fail(400, 'invalid', own.problem)
      let changed = 0
      for (const id of idList(body)) {
        const s = await kv.get<StoredSleep>('sleeps', id)
        if (s && !s.deletedAt) { await kv.put('sleeps', id, { ...s, own: own.own, updatedAt: Date.now() }); changed++ }
      }
      return { changed }
    },
    'POST /api/v1/sleeps/delete': async (_p, _q, body) => {
      const deleted: string[] = []
      for (const id of idList(body)) {
        const s = await kv.get<StoredSleep>('sleeps', id)
        if (s && !s.deletedAt) { await kv.put('sleeps', id, { ...s, deletedAt: Date.now(), updatedAt: Date.now() }); deleted.push(id) }
      }
      return { deleted }
    },
    'POST /api/v1/sleeps/restore': async (_p, _q, body) => {
      let restored = 0
      for (const id of idList(body)) {
        const s = await kv.get<StoredSleep>('sleeps', id)
        if (s?.deletedAt) { await kv.put('sleeps', id, { ...s, deletedAt: null, updatedAt: Date.now() }); restored++ }
      }
      return { restored }
    },
    'GET /api/v1/vitals': async () => {
      const last = new Map<string, string>()
      for (const k of await kv.keys('curves')) { const [m, day] = k.split('|'); if (day > (last.get(m) ?? '')) last.set(m, day) }
      const curves = (await Promise.all([...last].map(([m, day]) => curvesIn(day, day, m)))).flat()
      const lastDay = (await liveSleeps('1990-01-01', '9999-12-31')).reduce((d, s) => (s.day > d ? s.day : d), '')
      return vitals(lastDay ? (await nightsOf(lastDay, lastDay)).at(-1) ?? null : null, bestCurves(curves))
    },
    'POST /api/v1/bands/delete': async (_p, _q, body) => {
      const device = body?.device
      if (typeof device !== 'string' || !device) throw fail(400, 'invalid', 'device is the name of a band')
      const keys = (await kv.keys('curves')).filter(k => k.split('|').slice(2).join('|') === device)
      for (const k of keys) await kv.del('curves', k)
      const sleeps = (await kv.all<StoredSleep>('sleeps')).filter(s => s.device === device)
      for (const s of sleeps) await kv.del('sleeps', s.id)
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
    /** Anything kept here that a server doesn't have yet. */
    async hasData() {
      for (const s of DATA) if ((await kv.keys(s)).length) return true
      return !!(await kv.get<ProfileFields>('meta', 'profile'))?.updatedAt
    },
    /** Everything gone (it is on a server now). */
    async clear() {
      for (const s of ['meta', ...DATA] as const) await kv.clear(s)
    },
  }
}

export type Local = ReturnType<typeof createLocal>
