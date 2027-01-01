// Training sessions and the days' steps and active energy (docs/DATA_MODEL.md#sessions). The checks and the rule that
// keeps one session however many ways it arrives are core/sessions.ts, shared with the phone's standalone mode.

import crypto from 'node:crypto'
import { HttpError, json, readJson } from './http.js'
import { activitySummary, checkDaily, checkSession, isSport, shiftDay, sessionDecision, SPORTS, withoutCopies } from '../core/sessions.ts'
import { dayOf, validZone } from '../core/measurements.ts'
import { bmrOn, energyFor } from '../core/energy.ts'
import { stepsOfDays, withBandSteps } from '../core/curves.ts'

const MAX_BATCH = 500
const DAY = 86400_000

export function createSessions({ db, auth, profile }) {
  const q = {
    byId: db.prepare('SELECT * FROM sessions WHERE id = ?'),
    mine: db.prepare('SELECT * FROM sessions WHERE id = ? AND user_id = ? AND deleted_at IS NULL'),
    bySource: db.prepare('SELECT * FROM sessions WHERE user_id = ? AND source = ? AND source_ref = ?'),
    byApp: db.prepare('SELECT * FROM sessions WHERE user_id = ? AND app_ref = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1'),
    near: db.prepare(`SELECT * FROM sessions WHERE user_id = ? AND deleted_at IS NULL AND origin IS ? AND sport = ? AND start_at BETWEEN ? AND ?
      ORDER BY abs(start_at - ?) LIMIT 1`),
    insert: db.prepare(`INSERT INTO sessions (id, user_id, sport, start_at, end_at, tz, title, kcal, total_kcal, distance_m, elev_gain_m, hr_avg, hr_max,
      details, source, source_ref, origin, app_ref, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    update: db.prepare(`UPDATE sessions SET sport = ?, start_at = ?, end_at = ?, tz = ?, title = ?, kcal = ?, total_kcal = ?, distance_m = ?, elev_gain_m = ?,
      hr_avg = ?, hr_max = ?, details = ?, origin = ?, app_ref = ?, updated_at = ? WHERE id = ?`),
    remove: db.prepare('UPDATE sessions SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL'),
    restore: db.prepare('UPDATE sessions SET deleted_at = NULL, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL'),
    inWindow: db.prepare(`SELECT id, source_ref FROM sessions WHERE user_id = ? AND source = ? AND deleted_at IS NULL AND start_at BETWEEN ? AND ?`),
    putDay: db.prepare(`INSERT INTO daily_activity (user_id, day, steps, active_kcal, total_kcal, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (user_id, day) DO UPDATE SET steps = excluded.steps, active_kcal = excluded.active_kcal, total_kcal = excluded.total_kcal,
      updated_at = excluded.updated_at`),
    inRange: db.prepare('SELECT * FROM sessions WHERE user_id = ? AND deleted_at IS NULL AND start_at BETWEEN ? AND ?'),
    weighIns: db.prepare("SELECT type, at, value FROM measurements WHERE user_id = ? AND type = 'weight' AND deleted_at IS NULL ORDER BY at"),
    days: db.prepare('SELECT * FROM daily_activity WHERE user_id = ? AND day BETWEEN ? AND ? ORDER BY day'),
    // What a band counted through the day, and what Health Connect did
    counted: db.prepare("SELECT metric, day, tz, sum, points FROM curves WHERE user_id = ? AND metric IN ('steps', 'steps_hc') AND day BETWEEN ? AND ?"),
    // Those with an app of their own that overlap a stretch: what a copy is told by
    owned: db.prepare('SELECT * FROM sessions WHERE user_id = ? AND deleted_at IS NULL AND app_ref IS NOT NULL AND start_at <= ? AND end_at >= ?'),
    recent: db.prepare('SELECT * FROM sessions WHERE user_id = ? AND deleted_at IS NULL AND start_at >= ? ORDER BY start_at'),
  }

  const view = r => ({
    id: r.id, sport: r.sport, start: r.start_at, end: r.end_at, tz: r.tz, title: r.title, kcal: r.kcal, totalKcal: r.total_kcal, distanceM: r.distance_m,
    elevGainM: r.elev_gain_m, hrAvg: r.hr_avg, hrMax: r.hr_max, details: JSON.parse(r.details), source: r.source, sourceRef: r.source_ref,
    origin: r.origin, appRef: r.app_ref, createdAt: r.created_at, updatedAt: r.updated_at,
  })
  const dayView = r => ({ day: r.day, steps: r.steps, activeKcal: r.active_kcal, totalKcal: r.total_kcal, updatedAt: r.updated_at })
  const weighIns = userId => q.weighIns.all(userId).map(r => ({ type: r.type, at: r.at, value: JSON.parse(r.value) }))
  /** The stored days with the band's steps, stretch by stretch (core/curves.ts stepsOfDays). */
  const daysOf = (userId, from, to) => withBandSteps(q.days.all(userId, from, to).map(dayView), stepsOfDays(q.counted.all(userId, from, to), c => JSON.parse(c.points)))
  /** Rows as sessions, without what another app noticed by itself over one of ours (core/sessions.ts withoutCopies). */
  function shown(userId, rows) {
    if (!rows.length) return []
    const to = rows.reduce((m, r) => Math.max(m, r.end_at), 0)
    const from = rows.reduce((m, r) => Math.min(m, r.start_at), Infinity)
    return withoutCopies(rows.map(view), q.owned.all(userId, to, from).map(view))
  }
  const kept = r => r && { ...view(r), deletedAt: r.deleted_at }

  /** One checked session: inserted, updated, or left (core/sessions.ts sessionDecision). Answers [row, created]. */
  function save(userId, s, now) {
    if (s.id) {
      const same = q.byId.get(s.id)
      if (same) {
        if (same.user_id !== userId) throw new HttpError(409, 'id-taken', 'that id belongs to another session')
        return [same, false]
      }
    }
    const d = sessionDecision(s, {
      same: s.sourceRef ? kept(q.bySource.get(userId, s.source, s.sourceRef)) : null,
      sameApp: s.appRef ? kept(q.byApp.get(userId, s.appRef)) : null,
      near: s.appRef ? null : kept(q.near.get(userId, s.origin, s.sport, s.start - 120_000, s.start + 120_000, s.start)),
    })
    if (d.action === 'exists' || d.action === 'skip') return [q.byId.get(d.id), false]
    if (d.action === 'update') {
      const r = q.byId.get(d.id)
      const before = JSON.stringify([r.sport, r.start_at, r.end_at, r.tz, r.title, r.kcal, r.total_kcal, r.distance_m, r.elev_gain_m, r.hr_avg, r.hr_max, r.details, r.origin, r.app_ref])
      const after = [s.sport, s.start, s.end, s.tz, s.title, s.kcal, s.totalKcal, s.distanceM, s.elevGainM, s.hrAvg, s.hrMax, JSON.stringify(s.details), s.origin, s.appRef]
      if (JSON.stringify(after) !== before) q.update.run(...after, now, d.id)
      return [q.byId.get(d.id), false]
    }
    if (d.supersede) q.remove.run(now, now, d.supersede, userId)
    const id = s.id ?? crypto.randomUUID()
    q.insert.run(id, userId, s.sport, s.start, s.end, s.tz, s.title, s.kcal, s.totalKcal, s.distanceM, s.elevGainM, s.hrAvg, s.hrMax,
      JSON.stringify(s.details), s.source, s.sourceRef, s.origin, s.appRef, now, now)
    return [q.byId.get(id), true]
  }

  /**
   * Checked sessions in one transaction. [prune]: every session of that source starting in [from, to] that is not in
   * the list went away there (deleted in Health Connect): it goes here too. For the routes and the links.
   */
  function saveMany(userId, list, now = Date.now(), prune = null) {
    return db.tx(() => {
      const out = list.map(s => save(userId, s, now))
      let pruned = 0
      if (prune) {
        const sent = new Set(list.filter(s => s.source === prune.source).map(s => s.sourceRef))
        for (const r of q.inWindow.all(userId, prune.source, prune.from, prune.to)) {
          if (!sent.has(r.source_ref)) pruned += q.remove.run(now, now, r.id, userId).changes
        }
      }
      return { out, pruned }
    })
  }

  const ids = body => {
    if (!Array.isArray(body.ids) || !body.ids.length || body.ids.length > 5000 || body.ids.some(x => typeof x !== 'string')) {
      throw new HttpError(400, 'invalid', 'from 1 to 5000 ids')
    }
    return [...new Set(body.ids)]
  }

  const routes = {
    // ?from=<ms>&to=<ms>&before=<ms>&sport=<sport>&limit=<n>: newest first
    'GET /api/v1/sessions': async (req, res, _p, url) => {
      const user = auth.requireUser(req)
      const sport = url.searchParams.get('sport')
      if (sport && !isSport(sport)) throw new HttpError(400, 'invalid', `sport must be one of ${SPORTS.join(', ')}`)
      const num = k => (url.searchParams.has(k) ? Number(url.searchParams.get(k)) : null)
      const [from, to, before] = [num('from'), num('to'), num('before')]
      if ([from, to, before].some(v => v !== null && !Number.isFinite(v))) throw new HttpError(400, 'invalid', 'from, to and before are epoch milliseconds')
      const limit = Math.min(1000, Math.max(1, num('limit') ?? 200))
      const rows = db.prepare(`SELECT * FROM sessions WHERE user_id = ? AND deleted_at IS NULL ${sport ? 'AND sport = ?' : ''}
          ${from !== null ? 'AND start_at >= ?' : ''} ${to !== null ? 'AND start_at <= ?' : ''} ${before !== null ? 'AND start_at < ?' : ''}
          ORDER BY start_at DESC LIMIT ?`)
        .all(user.id, ...[sport, from, to, before].filter(v => v !== null), limit + 1)
      json(res, 200, { sessions: shown(user.id, rows.slice(0, limit)), more: rows.length > limit })
    },

    // { sessions: [...], prune?: { source: 'healthconnect', from, to } }: up to 500 at once
    'POST /api/v1/sessions': async (req, res) => {
      const user = auth.requireUser(req)
      const body = await readJson(req, 2 * 1024 * 1024)
      if (!Array.isArray(body.sessions) || body.sessions.length > MAX_BATCH) throw new HttpError(400, 'invalid', `up to ${MAX_BATCH} sessions`)
      const now = Date.now()
      const checked = body.sessions.map((b, i) => {
        const r = checkSession(b, now)
        if (!r.ok) throw new HttpError(400, 'invalid', `session ${i}: ${r.problem}`, { field: r.field, index: i })
        return r.s
      })
      let prune = null
      if (body.prune != null) {
        const p = body.prune
        if (p.source !== 'healthconnect' || !Number.isFinite(p.from) || !Number.isFinite(p.to) || p.from > p.to) {
          throw new HttpError(400, 'invalid', 'prune is { source: healthconnect, from, to }')
        }
        prune = { source: p.source, from: p.from, to: p.to }
      }
      const { out, pruned } = saveMany(user.id, checked, now, prune)
      const created = out.filter(([, c]) => c).length
      json(res, created ? 201 : 200, { sessions: out.map(([r]) => view(r)), created, existing: out.length - created, pruned })
    },

    'GET /api/v1/sessions/:id': async (req, res, { id }) => {
      const user = auth.requireUser(req)
      const r = q.mine.get(id, user.id)
      if (!r) throw new HttpError(404, 'not-found', 'no such session')
      json(res, 200, view(r))
    },

    // { ids }: deleted here (one from Health Connect does not come back); answers them, for an undo
    'POST /api/v1/sessions/delete': async (req, res) => {
      const user = auth.requireUser(req)
      const list = ids(await readJson(req, 512 * 1024))
      const now = Date.now()
      const deleted = db.tx(() => list.filter(id => q.remove.run(now, now, id, user.id).changes))
      json(res, 200, { deleted })
    },

    'POST /api/v1/sessions/restore': async (req, res) => {
      const user = auth.requireUser(req)
      const list = ids(await readJson(req, 512 * 1024))
      const now = Date.now()
      const restored = db.tx(() => list.filter(id => q.restore.run(now, id, user.id).changes)).length
      json(res, 200, { restored })
    },

    // { days: [{ day, steps, activeKcal, totalKcal }] }: what Health Connect added up, the latest wins
    'PUT /api/v1/daily': async (req, res) => {
      const user = auth.requireUser(req)
      const body = await readJson(req, 1024 * 1024)
      if (!Array.isArray(body.days) || body.days.length > 2000) throw new HttpError(400, 'invalid', 'up to 2000 days')
      const days = body.days.map((b, i) => {
        const r = checkDaily(b)
        if (!r.ok) throw new HttpError(400, 'invalid', `day ${i}: ${r.problem}`, { index: i })
        return r.d
      })
      const now = Date.now()
      db.tx(() => days.forEach(d => q.putDay.run(user.id, d.day, d.steps, d.activeKcal, d.totalKcal, now)))
      json(res, 200, { saved: days.length })
    },

    // ?from=YYYY-MM-DD&to=YYYY-MM-DD&tz=<zone>: what Health Connect gave, and with a zone each day's energy
    // (core/energy.ts) and the band's steps when they are more
    'GET /api/v1/daily': async (req, res, _p, url) => {
      const user = auth.requireUser(req)
      const from = url.searchParams.get('from') ?? '1990-01-01'
      const to = url.searchParams.get('to') ?? '9999-12-31'
      if (![from, to].every(d => /^\d{4}-\d{2}-\d{2}$/.test(d))) throw new HttpError(400, 'invalid', 'from and to are YYYY-MM-DD')
      const tz = url.searchParams.get('tz')
      if (!tz) return json(res, 200, { days: q.days.all(user.id, from, to).map(dayView) })
      if (!validZone(tz)) throw new HttpError(400, 'invalid', 'tz must be an IANA time zone')
      const span = [Date.parse(from + 'T00:00:00Z') - DAY, Math.min(Date.parse(to + 'T23:59:59Z') + DAY, 8.64e15)]
      const sessions = shown(user.id, q.inRange.all(user.id, ...span))
      json(res, 200, { days: energyFor(daysOf(user.id, from, to), sessions, weighIns(user.id), profile.fields(user.id), tz, Date.now(), { from, to }) })
    },

    // Today and the last 7 days (core/sessions.ts activitySummary), in the person's zone: ?tz=Europe/Madrid
    'GET /api/v1/activity': async (req, res, _p, url) => {
      const user = auth.requireUser(req)
      const tz = url.searchParams.get('tz') || 'UTC'
      if (!validZone(tz)) throw new HttpError(400, 'invalid', 'tz must be an IANA time zone')
      const now = Date.now()
      const today = dayOf(now, tz)
      const sessions = shown(user.id, q.recent.all(user.id, now - 9 * DAY))
      const p = profile.fields(user.id)
      const w = weighIns(user.id)
      const range = { from: shiftDay(today, -7), to: today }
      const days = energyFor(daysOf(user.id, range.from, range.to), sessions, w, p, tz, now, range)
      json(res, 200, activitySummary(sessions, days, today, (at, z) => dayOf(at, z || tz), { bmr: bmrOn(now, w, p), activityLevel: p.activityLevel }))
    },
  }
  return { routes, saveMany, view, dayView }
}
